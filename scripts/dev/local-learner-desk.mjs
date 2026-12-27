// L30. Real admin/learner cross-check for one explicitly named synthetic
// account. No raw identity, cookie, password, answer or request key in logs.
import assert from 'node:assert/strict'
import {createHash,randomUUID,X509Certificate} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {localCertificate,gatewayOrigin} from './local-iam.mjs'
import {localClient} from './local-learner.mjs'
import {loginUrl,localBrowserContext} from './local-browser-policy.mjs'
import {checkDocker,containers,run} from './windows/local.mjs'

const [mode,alias,...rest]=process.argv.slice(2)
assert(['--exercise','--history','--revoked'].includes(mode)&&!rest.length&&/^trail-[0-9a-f]{10}$/.test(alias))
const origin='http://127.0.0.1:18181'
function actor(name){
  const base='.runtime/local-accounts/'+name
  const row=JSON.parse(readFileSync(base+'.json','utf8'))
  assert(row.identifier===readFileSync(base+'.registered','utf8')&&
    new RegExp('^lab-'+name+'-[0-9a-f]{10}@local[.]invalid$').test(row.identifier))
  return row
}
actor(alias)
const auth=actor('learner-desk-lab')
const learner=localClient(),desk=localClient(),anon=localClient()
let browser,stage='initialize'
const errors=[],codes=[]
try{
  await learner.start(alias)
  await desk.start('learner-desk-lab')
  const [user,staff]=await Promise.all([learner.call('GET','/iam/principal/me'),desk.call('GET','/iam/principal/me')])
  const id=user.principalId
  assert(/^[0-9a-f-]{36}$/.test(id)&&id!==staff.principalId)
  const parent='/admin/learners/'+id
  const target=()=>learner.call('GET','/learner/targets')
  const prefs=()=>learner.call('GET','/learner/preferences')
  const profile=async()=>(await desk.call('GET',parent+'/profile')).profile
  const endpoints=['profile','plans','srs','assessments']
  const get=async key=>desk.call('GET',parent+'/'+key)
  stage='isolation'
  for(const key of endpoints){
    await anon.call('GET',parent+'/'+key,undefined,[401])
    await learner.call('GET',parent+'/'+key,undefined,[403])
    if(mode==='--revoked')await desk.call('GET',parent+'/'+key,undefined,[403])
  }
  if(mode==='--revoked'){
    console.log(JSON.stringify({result:'PASS',mode,denied:endpoints.length}))
  }else{
    const initial=await profile()
    assert.equal(initial.subjectId,id)
    const before=await target()
    const expectedTheme='DARK'
    const permissions=['admin.learner.read','admin.learner.write','admin.learning.read','admin.assessment.read']
    assert(permissions.every(p=>staff.permissions.includes(p))&&!staff.permissions.includes('admin.learning.write'))
    const details=await get('plans')
    assert(details.plans.length>0&&details.srsOverview.total>=1)
    assert((await get('srs')).subjectId===id)
    const snapshot=await get('assessments')
    const stem=parent+'/commands'
    await learner.call('POST',stem,{command:'SET_GOAL',goalType:'FOUNDATION',dailyMinutes:15,expectedStateVersion:initial.version},[403])
    assert.equal((await profile()).version,initial.version)
    stage='login'
    const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({type:'spki',format:'der'})).digest('base64')
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
    const context=await localBrowserContext(browser,origin,{viewport:{width:1440,height:960},locale:'zh-CN'},()=>errors.push('blocked'))
    const posted=[]
    await context.route(gatewayOrigin+'/api/v1'+stem,route=>{
      const req=route.request()
      if(req.method()!=='POST')return route.fallback()
      const body=req.postDataJSON()
      if(mode!=='--exercise'||!['UPDATE_PREFERENCES','SET_GOAL'].includes(body.command)||
         body.expectedVersion!==undefined||!Number.isInteger(body.expectedStateVersion)||
         (body.command==='SET_GOAL'&&(body.goalType!=='FOUNDATION'||body.dailyMinutes!==15))||
         (body.command==='UPDATE_PREFERENCES'&&body.themeMode!==expectedTheme))return route.abort()
      posted.push({body,key:req.headers()['idempotency-key']})
      return route.continue()
    })
    const page=await context.newPage()
    page.setDefaultTimeout(20000)
    page.on('pageerror',()=>errors.push('page'))
    page.on('console',m=>{if(m.type()==='error')errors.push('console')})
    page.on('response',r=>{if(r.url().startsWith(gatewayOrigin+'/api/v1/admin/learners')&&r.request().method()!=='OPTIONS')codes.push(r.status())})
    await page.goto(origin+'/login')
    await page.locator('input[name=identifier]:visible').first().fill(auth.identifier)
    await page.locator('input[name=password]:visible').first().fill(auth.password)
    const [authn]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
      page.locator('button[type=submit]').first().click()])
    assert.equal(authn.status(),200)
    await page.waitForURL(url=>!url.pathname.includes('login'))
    await page.waitForLoadState('networkidle')
    const button=name=>page.getByRole('button',{name,exact:true})
    const lookup=async()=>{
      stage='search'
      await page.goto(origin+'/learners')
      await page.locator('.learner-toolbar input').first().fill(id)
      await button('检索').click()
      const subject=page.locator('.learner-directory .el-table__body tbody tr').filter({hasText:id})
      await subject.first().click()
      await page.locator('.learner-profile').waitFor()
      await page.waitForLoadState('networkidle')
    }
    const change=async(selector,option,name)=>{
      stage=selector
      await page.locator('[data-learner-'+selector+']').first().click()
      await page.locator('.el-select-dropdown__item:visible').filter({hasText:option}).first().click()
      const [reply]=await Promise.all([page.waitForResponse(r=>r.url()===gatewayOrigin+'/api/v1'+stem&&r.request().method()==='POST'),
        button(name).click()])
      assert.equal(reply.status(),202)
      const receipt=(await reply.json()).data
      assert(receipt.subjectId===id&&!receipt.replayed&&receipt.status==='ACCEPTED')
      await page.waitForLoadState('networkidle')
      const {body,key}=posted.at(-1)
      assert(key)
      const repeat=await desk.call('POST',stem,body,[202],key)
      assert(repeat.replayed&&repeat.profileVersion===receipt.profileVersion)
      await desk.call('POST',stem,body,[409],randomUUID())
      assert.equal((await profile()).version,receipt.profileVersion)
    }
    await lookup()
    if(mode==='--exercise'){
      if(initial.preferences?.themeMode!==expectedTheme)await change('theme','深色','更新偏好')
      if(before.dailyQuotaMinutes!==15)await change('budget','15 分钟','更新目标')
      await lookup()
    }
    stage='readback'
    const current=await profile(),goals=await target(),settings=await prefs()
    assert(current.preferences.themeMode===expectedTheme&&settings.themeMode===expectedTheme)
    assert(current.goal.dailyMinutes===15&&goals.dailyQuotaMinutes===15)
    assert.equal(current.goal.startingLevel,initial.goal.startingLevel)
    for(const name of ['计划','复习队列','测评'])await page.getByRole('tab',{name,exact:true}).click()
    if(mode==='--history'){
      stage='current-records'
      const activity=await get('assessments')
      assert.equal(activity.placements.length,1)
      assert.equal(activity.practiceReports.length,2)
      assert.doesNotMatch(JSON.stringify(activity),/answerHash|answerRule|correctOption|answers_json|items_json|pin_json|selectedOptionId|answer_hash|snapshot_hash/i)
      const summary=(await learner.call('GET','/assessment/placement/sessions/latest')).completedResult
      assert.match(summary.reportId,/^rpt_[a-z0-9]+$/)
      const report=await learner.call('GET','/assessment/placement/reports/'+encodeURIComponent(summary.reportId))
      const result=report.result??report
      assert.equal(result.reportId,summary.reportId)
      assert.equal(result.resultKind,'ASSESSED')
      assert.match(result.referenceLevel,/^[ABC][12]$/)
      assert(Number.isInteger(result.aggregateScore)&&result.aggregateScore>=0&&result.aggregateScore<=100)
      assert.equal(activity.placements[0].resultKind,result.resultKind)
      assert.equal(activity.placements[0].referenceLevel,result.referenceLevel)
      assert.notEqual(activity.placements[0].aggregateScore,null)
      assert.equal(Number(activity.placements[0].aggregateScore),result.aggregateScore)
      checkDocker()
      const db=containers(['mysql']).mysql
      const facts=run('docker',['exec','-i',db.id,'sh','-ec',
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot --default-character-set=utf8mb4 -NB assessment_service'],
        {input:"SELECT score_bucket,mastery_signal FROM b10_assessment_report WHERE tenant_id='platform' AND principal_id='"+id+"' ORDER BY generated_at DESC,report_id DESC;"})
      assert.deepEqual(facts.split(/\r?\n/),activity.practiceReports.map(r=>r.scoreBucket+'\t'+r.masterySignal))
      for(const [part,count]of [['placements',1],['practice',2]]){
        const rows=page.locator('[data-learner-'+part+'] .el-table__body tr.el-table__row')
        await rows.first().waitFor()
        assert.equal(await rows.count(),count)
        if(part==='placements'){
          const cells=await rows.first().locator('td .cell').allTextContents()
          assert.deepEqual(cells.slice(1,3).map(value=>value.trim()),[result.referenceLevel,String(result.aggregateScore)])
        }
      }
      for(const width of [1440,768,390]){
        await page.setViewportSize({width,height:960})
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      }
    }
    assert.deepEqual(errors,[])
    assert(codes.every(v=>v===200||v===202))
    console.log(JSON.stringify({result:'PASS',mode,readRequests:codes.length-posted.length,writes:posted.length,
      history:mode==='--history',plans:details.plans.length,states:details.srsOverview.total,
      reports:snapshot.practiceReports?.length,placements:snapshot.placements?.length,profileSynced:true,
      anonymous:401,learner:403,deniedWrites:1}))
  }
}catch(e){
  console.error(JSON.stringify({result:'FAIL',stage,name:e.name,line:e.stack?.split('\n').find(l=>l.includes('local-learner-desk.mjs:')),
    codes,errors,actorStatus:desk.calls.at(-1)?.status,learnerStatus:learner.calls.at(-1)?.status}))
  process.exitCode=1
}finally{await browser?.close(); await Promise.all([learner.finish(),desk.finish()])}
