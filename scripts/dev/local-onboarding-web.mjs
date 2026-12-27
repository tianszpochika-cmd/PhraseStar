// L36-03. A new adult synthetic account. All business writes originate from the rendered Web client.
import assert from 'node:assert/strict'
import {X509Certificate,createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {localClient,newBrowserLearner,requiredDocuments} from './local-learner.mjs'
import {localCertificate,gatewayOrigin,iamOrigin,learnerOrigin} from './local-iam.mjs'
import {localBrowserContext,loginUrl,onboardingDiagnostics} from './local-browser-policy.mjs'
import {checkDocker,containers,run} from './windows/local.mjs'
import {practiceUnits,workbookPracticeUnits} from '../content/local-practice-units.mjs'
import {workbooks} from '../content/practice-workbooks.mjs'

const cycle=process.argv[2]==='--cycle'
assert.deepEqual(process.argv.slice(2),[cycle?'--cycle':'--verify'])
assert.equal(learnerOrigin,'http://127.0.0.1:18180')
checkDocker()
const mysql=containers(['mysql']).mysql
assert(mysql?.healthy)
const register=iamOrigin+'/api/v1/auth/register'
const api=gatewayOrigin+'/api/v1'
const actor=newBrowserLearner('web')
const counters={blocked:0,errors:0,answers:0,consents:0}
const statuses=[]
const diagnostics=[],denials=[],unexpected=[]
const writes=new Set(['POST /iam/adult-gate','PUT /iam/consents','PATCH /learner/profile','PATCH /learner/preferences',
  'PUT /learner/targets','POST /assessment/placement/sessions','POST /learning/plans:ensure'])
let browser,stage='init'
let followup
let documents
const signatures=[]
async function windowFor(registration){
  const ctx=await localBrowserContext(browser,learnerOrigin,{viewport:{width:1280,height:870},locale:'zh-CN'},()=>counters.blocked++)
  await ctx.route('**/*',route=>{
    const req=route.request()
    if(registration&&req.url()===register&&req.method()==='POST'){
      const payload=req.postDataJSON()
      if(payload.identifier===actor.identifier&&payload.password===actor.password)return route.continue()
    }
    if(req.url().startsWith(api+'/')&&!req.url().includes('?')){
      const name=req.method()+' '+req.url().slice(api.length)
      if(cycle&&/^POST \/learning\/(?:practice\/today\/ltask_due_\d+\/open|tasks\/ltask_due_\d+\/complete|practice\/repair\/[a-zA-Z0-9_-]+\/(?:open|complete))$/.test(name)
        ||cycle&&/^POST \/assessment\/sessions\/asess_[A-Za-z0-9_.:-]+\/attempts$/.test(name))return route.continue()
      if(writes.has(name)||/^POST \/assessment\/placement\/sessions\/asess_[a-z0-9_-]+\/responses$/i.test(name)){
        if(!/(password|identifier)/i.test(req.postData()??''))return route.continue()
      }
    }
    return route.fallback()
  })
  const page=await ctx.newPage()
  const messages=onboardingDiagnostics(page)
  diagnostics.push(messages)
  page.setDefaultTimeout(19000)
  page.on('pageerror',()=>counters.errors++)
  page.on('response',r=>{
    if(!r.url().startsWith(api+'/')&&!r.url().startsWith(iamOrigin+'/api/v1/'))return
    const method=r.request().method()
    if(method==='OPTIONS')return
    const route=new URL(r.url()).pathname.split('/').slice(3,5).join('/')
    if(method!=='GET'||r.status()>=400)statuses.push([method,route,r.status()])
    if(r.status()>=400){
      const path=new URL(r.url()).pathname.slice('/api/v1'.length)
      const absent=method==='GET'&&r.status()===404&&['/learner/targets','/assessment/placement/sessions/latest','/learning/plans/current'].includes(path)
      if(absent)messages.expected(r)
      else if(method==='GET'&&r.status()===403&&path==='/learner/targets'&&counters.consents===0){
        messages.expected(r)
        denials.push(r.json().then(body=>!body.data&&(body.error?.code??body.code)==='CONSENT_REQUIRED').catch(()=>false))
      }
      else unexpected.push([method,route,r.status()])
    }
    if(r.ok()&&method==='PUT'&&r.url()===api+'/iam/consents'){
      signatures.push(r.request().postDataJSON())
      counters.consents++
    }
    if(r.ok()&&method==='POST'&&r.url().endsWith('/responses'))counters.answers++
  })
  return page
}

async function practiceAndRepair(page,queue){
  const questions=new Map([...practiceUnits(),...workbookPracticeUnits(workbooks())].flatMap(unit=>
    unit.content.gradableQuestions.map(q=>[String(q.itemId),q])))
  const item=queue.items.find(row=>row.arrangement==='DUE'&&questions.has(row.itemId))
  assert(item&&queue.completedTodayCount===0)
  const match=(method,path)=>r=>r.request().method()===method&&r.url().split('?')[0]===api+path
  const post=path=>page.waitForResponse(match('POST',path))
  async function answer(assignment,path,correct){
    const q=questions.get(String(assignment.question.itemId))
    assert(q&&q.stem===assignment.question.stem)
    const key=assignment.question.options.find(o=>(o.optionId===q.answerRule.correctOption)===correct)?.optionId
    assert.match(key,/^[a-z]$/)
    await page.locator('[data-answer-option="'+key+'"]:visible').click()
    const [grade,saved]=await Promise.all([
      post('/assessment/sessions/'+assignment.sessionId+'/attempts'),post(path),
      page.locator('[data-submit-practice]:visible').click()
    ])
    assert(grade.ok()&&saved.ok())
    assert.equal((await grade.json()).data.scoreBucket,correct?'FULL':'ZERO')
    await page.locator('[data-practice-explanation]:visible').first().waitFor()
    return (await saved.json()).data
  }
  stage='first-practice'
  const [opened]=await Promise.all([post('/learning/practice/today/'+item.practiceTaskId+'/open'),
    page.locator('[data-due-item="'+item.itemId+'"] [data-start-verified-today]:visible').first().click()])
  const first=(await opened.json()).data
  assert.equal(String(first.question.itemId),item.itemId)
  const closed=await answer(first,'/learning/tasks/'+item.practiceTaskId+'/complete',false)
  assert.equal(closed.status,'COMPLETED')
  await page.locator('[data-completed-today="1"]:visible').first().waitFor()
  stage='mistakes'
  await page.goto(learnerOrigin+'/mistakes')
  const launch=page.locator('[data-mistake-item="'+item.itemId+'"] [data-start-verified-repair]')
  const [next]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().startsWith(api+'/learning/practice/repair/')&&r.url().endsWith('/open')),launch.click()])
  assert(next.ok())
  const variant=(await next.json()).data
  assert.notEqual(String(variant.question.itemId),item.itemId)
  assert.equal(variant.repairProgress.verificationStage,'IMMEDIATE_REPAIR')
  stage='repair'
  const receipt=await answer(variant,next.url().slice(api.length,-5)+'/complete',true)
  assert.equal(receipt.status,'PASSED')
  assert.equal(receipt.repairProgress.workflowState,'DELAY_VERIFY_D1')
  stage='scheduled'
  await page.reload()
  const scheduled=page.locator('[data-mistake-item="'+item.itemId+'"] [data-repair-scheduled]')
  await scheduled.waitFor()
  assert((await scheduled.innerText()).includes(receipt.repairProgress.scheduledDueLocalDate))
  assert.equal(await launch.count(),0)
  return {corrected:1,stage:receipt.repairProgress.verificationStage,due:receipt.repairProgress.scheduledDueLocalDate}
}

async function runFlow(){
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
  stage='registration'
  const first=await windowFor(true)
  await first.goto(learnerOrigin+'/register')
  await first.locator('#register-identifier').fill(actor.identifier)
  await first.locator('#register-password').fill(actor.password)
  await first.locator('#register-confirm').fill(actor.password)
  const [created]=await Promise.all([first.waitForResponse(r=>r.url()===register&&r.request().method()==='POST'),
    first.locator('button[type=submit]').click()])
  actor.registered(created)
  await first.locator('#adult-birth-year').waitFor()
  stage='signout'
  await Promise.all([first.waitForURL('**/login**'),first.locator('.setup-cancel').click()])
  await first.context().close()
  stage='sign-in'
  const page=await windowFor(false)
  await page.goto(learnerOrigin+'/login')
  await page.locator('input[name=identifier]:visible').first().fill(actor.identifier)
  await page.locator('input[name=password]:visible').first().fill(actor.password)
  const [loggedIn]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click()])
  assert.equal(loggedIn.status(),200)
  stage='age'
  await page.locator('#adult-birth-year').fill('1995')
  assert(await page.locator('button[type=submit]').isDisabled())
  await page.locator('input[type=checkbox]:visible').check()
  const published=page.waitForResponse(async response=>{
    if(response.url()!==api+'/iam/principal/me'||!response.ok()||response.request().method()!=='GET')return false
    const data=(await response.json()).data
    return Array.isArray(data?.publishedConsentDocuments??data?.principal?.publishedConsentDocuments)
  })
  await page.locator('button[type=submit]').click()
  stage='consents'
  documents=requiredDocuments((await (await published).json()).data)
  const items=page.locator('[data-consent-purpose]')
  await page.locator('.consent-body summary').first().waitFor()
  assert.equal(await items.count(),3)
  for(const key of ['ACCOUNT_TERMS','PRIVACY_NOTICE','ADULT_LEARNING_ELIGIBILITY']){
    const item=page.locator('[data-consent-purpose="'+key+'"]')
    assert(!await item.locator('input').isChecked())
    await item.locator('summary').click()
    assert((await item.locator('details p').innerText()).startsWith('本地验收样例'))
    assert((await item.locator('small').innerText()).includes('local-acceptance-v1'))
    await item.locator('input').check()
  }
  await page.locator('button[type=submit]').click()
  stage='goal'
  const choice=page.locator('button.choice').filter({hasText:'成人零基础'})
  await choice.click()
  await page.locator('button.quota').filter({hasText:'15'}).click()
  assert.equal(await choice.getAttribute('aria-pressed'),'true')
  await page.locator('[data-primary-action="save-target"]').click()
  stage='open'
  await page.waitForURL('**/assessment**')
  await page.getByRole('button',{name:'开始',exact:true}).click()
  const seen=new Set()
  for(let i=1;i<=10;i++){
    stage='answer-'+i
    const card=page.locator('.question-card')
    await card.getByText('第 '+i+' 题，共 10 题',{exact:true}).waitFor()
    const stem=await card.locator('h3').innerText()
    assert(stem&& !seen.has(stem))
    seen.add(stem)
    const options=card.locator('button.option')
    assert(await options.count()>=2)
    await options.nth(i%2).click()
    await card.getByRole('button',{name:'提交答案',exact:true}).click()
  }
  stage='report'
  await page.locator('[data-placement-card]').waitFor()
  assert.equal(counters.answers,10)
  assert.equal(counters.consents,3)
  await page.getByRole('button',{name:'查看今日状态',exact:true}).click()
  await page.waitForURL('**/today**')
  await page.waitForLoadState('networkidle')
  stage='reload'
  const [today]=await Promise.all([page.waitForResponse(r=>r.request().method()==='GET'&&r.url().split('?')[0]===api+'/learning/today'),
    page.reload({waitUntil:'networkidle'})])
  assert.equal(new URL(page.url()).pathname,'/today')
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  if(cycle)followup=await practiceAndRepair(page,(await today.json()).data)
  counters.diagnostics=diagnostics.map(d=>d.report())
  assert(counters.diagnostics.every(row=>row.consoleErrors===0))
  assert((await Promise.all(denials)).every(Boolean))
  assert.deepEqual(unexpected,[])
  assert.equal(counters.errors+counters.blocked,0)
}
const owner=localClient()
try{
  await runFlow()
  stage='verify'
  await owner.start(actor.alias)
  const me=await owner.call('GET','/iam/principal/me')
  assert(me.status==='ACTIVE'&&me.consentState?.accepted)
  const consents=await owner.call('GET','/iam/consents')
  for(const doc of documents){
    const request=signatures.find(entry=>entry.type===doc.type)
    assert(request&&request.expectedDocumentDigest===doc.expectedDocumentDigest&&request.version===doc.version)
    assert(consents.items.some(row=>row.type===doc.type&&row.version===doc.version&&row.decision==='ACCEPTED'))
  }
  const goal=await owner.call('GET','/learner/targets')
  assert(goal.goalCode==='FOUNDATION'&&goal.targetLevel==='A1'&&goal.dailyQuotaMinutes===15)
  const session=await owner.call('GET','/assessment/placement/sessions/latest')
  assert.equal(session.status,'COMPLETED')
  const report=await owner.call('GET','/assessment/placement/reports/'+session.completedResult.reportId+'?include=review')
  assert.equal(report.review.items.length,10)
  const plan=await owner.call('GET','/learning/plans/current')
  const today=await owner.call('GET','/learning/today')
  assert(today.items.length>0)
  assert.deepEqual(today.items.map(t=>t.itemId),plan.tasks.map(t=>t.itemId))
  if(cycle){
    const book=await owner.call('GET','/mastery/mistakes?includeRepairAvailability=true')
    assert.equal(book.items.length,1)
    assert.equal(book.items[0].repairProgress.scheduledDueLocalDate,followup.due)
    const daily=await owner.call('GET','/learning/stats/daily-report')
    assert.equal(today.completedTodayCount,1)
    assert.deepEqual([daily.period.newItems,daily.period.reviewItems,daily.period.accuracy],[1,1,50])
  }
  const id=me.principalId
  assert.match(id,/^[a-f0-9-]{36}$/)
  const rows=run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB assessment_service'],
    {input:['p1_placement_session','p1_placement_response','p1_placement_result'].map(table=>
      "SELECT COUNT(*) FROM "+table+" WHERE tenant_id='platform' AND principal_id='"+id+"';").join('\n')})
  assert.deepEqual(rows.split(/\r?\n/).map(Number),[1,10,1])
  console.log(JSON.stringify({result:'PASS',surface:'WEB',goal:goal.goalCode,tasks:today.items.length,reviewed:10,followup,...counters}))
}catch(error){
  console.error(JSON.stringify({result:'FAIL',stage,name:error.name,line:error.stack?.split('\n').find(t=>t.includes('local-onboarding-web.mjs:')),
    statuses:statuses.slice(-12),unexpected,...counters}))
  process.exitCode=1
}finally{await browser?.close();await owner.finish()}
