// BC-029. Changing a target at the service desk must not silently replan.
// Reuse only the dedicated 5 -> 15 minute laboratory subject from L30.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID,createHash,X509Certificate} from 'node:crypto'
import {chromium} from 'playwright'
import {gatewayOrigin,learnerOrigin,localCertificate} from './local-iam.mjs'
import {localBrowserContext,loginUrl} from './local-browser-policy.mjs'
import {localClient} from './local-learner.mjs'
import {checkDocker,containers,run} from './windows/local.mjs'

const [mode,name,...other]=process.argv.slice(2)
assert(['--confirm','--read'].includes(mode)&&/^trail-[0-9a-f]{10}$/.test(name)&&!other.length)
const actor=JSON.parse(readFileSync('.runtime/local-accounts/'+name+'.json','utf8'))
assert(actor.identifier===readFileSync('.runtime/local-accounts/'+name+'.registered','utf8')
  &&new RegExp('^lab-'+name+'-[a-f0-9]{10}@local[.]invalid$').test(actor.identifier))
const client=localClient()
const path='/learning/plans:replan',view='/learning/plans/current',today='/learning/today'
let browser,stage='identify',posts=0
const errors=[]
try{
  await client.start(name)
  const {principalId:id}=await client.call('GET','/iam/principal/me')
  assert.match(id,/^[a-f0-9-]{36}$/)
  const goal=await client.call('GET','/learner/targets')
  assert.equal(goal.dailyQuotaMinutes,15)
  checkDocker()
  const db=containers(['mysql']).mysql
  assert(db.healthy)
  const facts=()=>run('docker',['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot --default-character-set=utf8mb4 -NB learning_service'],
    {input:"SELECT SHA2(JSON_ARRAY(practice_ref,settled_at,curriculum_outcome,content_version_id,target_version),256) FROM learning_verified_practice WHERE tenant_id='platform' AND principal_id='"+id+"' AND settled_at IS NOT NULL ORDER BY practice_ref;"})
  const completed=facts()
  assert.equal(completed.split(/\r?\n/).length,2)
  const before=await client.call('GET',view)
  const prior=await client.call('GET',today)
  assert.equal(prior.completedTodayCount,2)
  if(mode==='--confirm'){
    assert.equal(before.targetMinutes,5)
    assert.equal(prior.targetMinutes,5)
    stage='login'
    const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({type:'spki',format:'der'})).digest('base64')
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
    const context=await localBrowserContext(browser,learnerOrigin,{viewport:{width:1366,height:900},locale:'zh-CN'},()=>errors.push('blocked'))
    const url=gatewayOrigin+'/api/v1'+path
    await context.route(url,r=>{
      if(r.request().method()!=='POST')return r.fallback()
      const payload=r.request().postDataJSON()
      if(!payload.confirmImpact||payload.baseStateVersion!==before.planVersion||++posts!==1)return r.abort()
      return r.continue()
    })
    const page=await context.newPage()
    page.on('pageerror',()=>errors.push('page'))
    page.on('console',m=>{if(m.type()==='error')errors.push('console')})
    await page.goto(learnerOrigin+'/login')
    assert.equal(new URL(page.url()).origin,learnerOrigin)
    await page.locator('input[name=identifier]:visible').first().fill(actor.identifier)
    await page.locator('input[name=password]:visible').first().fill(actor.password)
    const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
      page.locator('button[type=submit]').first().click()])
    assert.equal(login.status(),200)
    await page.waitForURL(cur=>!cur.pathname.includes('/login'))
    await page.waitForLoadState('networkidle')
    stage='impact'
    await page.goto(learnerOrigin+'/settings/profile')
    const impact=page.locator('[data-plan-impact]:visible')
    await impact.waitFor()
    await page.waitForLoadState('networkidle')
    assert((await impact.textContent()).trim().length>8)
    assert.equal(posts,0)
    assert.equal((await client.call('GET',view)).planVersion,before.planVersion)
    const adjust=impact.locator('..').locator('button.button--primary:visible').first()
    assert(await adjust.isEnabled())
    stage='confirm'
    const [reply]=await Promise.all([page.waitForResponse(r=>r.url()===url&&r.request().method()==='POST'),adjust.click()])
    assert.equal(reply.status(),200)
    const receipt=(await reply.json()).data
    assert.equal(receipt.planVersion,before.planVersion+1)
    assert.equal(receipt.targetMinutes,15)
    assert.equal(receipt.planId,before.planId)
    const key=reply.request().headers()['idempotency-key']
    const match=reply.request().headers()['if-match']
    const body=reply.request().postDataJSON()
    assert.equal(String(before.planVersion),match)
    assert(key&&body.confirmImpact)
    await page.waitForLoadState('networkidle')
    stage='replay'
    const replay=await client.call('POST',path,body,[200],key,match)
    assert(replay.replayed&&replay.planVersion===receipt.planVersion)
    await client.call('POST',path,{...body,clientEventId:randomUUID()},[409],randomUUID(),match)
    assert.equal(posts,1)
    assert.deepEqual(errors,[])
  }
  stage='verify'
  const current=await client.call('GET',view)
  const now=await client.call('GET',today)
  assert.equal(current.planId,before.planId)
  assert(current.targetMinutes===15&&now.targetMinutes===15)
  assert.equal(now.completedTodayCount,2)
  assert.equal(facts(),completed)
  assert(now.dailyBudget.plannedMinutes<=Math.ceil(15*1.1))
  assert.equal(current.planVersion,now.planVersion)
  console.log(JSON.stringify({result:'PASS',mode,posts,old:before.targetMinutes,updated:now.targetMinutes,
    beforeVersion:before.planVersion,afterVersion:now.planVersion,preserved:now.completedTodayCount,planned:now.dailyBudget.plannedMinutes}))
}catch(e){
  console.error(JSON.stringify({result:'FAIL',stage,posts,errors,status:client.calls.at(-1)?.status,name:e.name,
    line:e.stack?.split('\n').find(l=>l.includes('local-learner-replan.mjs:'))}))
  process.exitCode=1
}finally{await browser?.close();await client.finish()}
