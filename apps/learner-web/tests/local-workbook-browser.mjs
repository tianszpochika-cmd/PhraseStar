// L45-01. Only new synthetic subjects, loopback origins and approved local trial copies.
// The offline answer key is an independent test oracle. The app never imports it.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto'
import { lstatSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { gatewayOrigin, learnerOrigin, localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { localBrowserContext, loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { root,checkDocker,containers,run,readJson,safeDirectory,docker } from '../../../scripts/dev/windows/local.mjs'
import { workbooks } from '../../../scripts/content/practice-workbooks.mjs'
import { workbookPracticeUnits } from '../../../scripts/content/local-practice-units.mjs'

const [mode,...extra]=process.argv.slice(2)
const readOnly=mode==='--readback'
const priorSetup=mode==='--verify' && extra.length===1 && /^book-[a-f0-9]{10}$/.test(extra[0])
assert.ok(readOnly?extra.length===2 && extra[0]!==extra[1] && extra.every(alias=>/^book-[a-f0-9]{10}$/.test(alias)):
  priorSetup || !extra.length && ['--web','--h5','--verify','--interrupt','--cross-item'].includes(mode))
const ports=readJson(join(root,'config/local-ports.json'))
const h5='http://'+ports.host+':'+ports.services['mobile-h5-dev'].port
assert.equal(h5,'http://127.0.0.1:18183')
assert.equal(learnerOrigin,'http://127.0.0.1:18180')
checkDocker()
const mysql=containers(['mysql']).mysql
assert.ok(mysql?.healthy)
const sql=(schema,query)=>docker('exec',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names "$1" -e "$2"','--',schema,query)
  .trim().split(/\s+/).map(Number)
const key=workbookPracticeUnits(workbooks())
const api=gatewayOrigin+'/api/v1'
const sessions='/assessment/sessions'
const outline='/content/learner/curriculum/outline'
const sealed=obj=>!/(correctOption|answerOptionId|answerRule|questionIds|ruleDigest|gradableQuestions|readingRuleSeal|answerKey|explanation)/i.test(JSON.stringify(obj))
const sha=s=>createHash('sha256').update(s).digest('hex')
function flatChoice(body){
  if(Object.keys(body).sort().join()!=='expectedStateVersion,items,submissionDigest,submissionId' ||
    !Array.isArray(body.items) || body.items.length!==1)return false
  const item=body.items[0]
  if(!item || item.sequence!==0 || item.responseType!=='CHOICE' || !Number.isSafeInteger(item.itemId)
    || !Array.isArray(item.selectedOptionIds) || item.selectedOptionIds.length!==1)return false
  const response={itemId:item.itemId,sequence:0,responseType:'CHOICE',selectedOptionIds:item.selectedOptionIds}
  const expected={...response,responseDigest:sha(JSON.stringify(response))}
  return JSON.stringify(item)===JSON.stringify(expected) && sha(JSON.stringify([expected]))===body.submissionDigest
}
safeDirectory(join(root,'.runtime'))
const folder=readOnly?undefined:mkdtempSync(join(root,'.runtime/l45-books-'))
const summary={blocked:0,errors:0,warnings:0,peerDenied:0,pages:[],evidence:folder?.slice(folder.lastIndexOf('l45-books-'))}
const status=[]
let interruptedUrl
let stranger
let browser,stage='init'
const assertOk=(ok,check)=>{if(!ok)throw new Error(check)}
const counts={A1:18,A2:28,B1:40,B2:40,C1:30,C2:25}
function credentials(alias){
  const dir=join(root,'.runtime/local-accounts')
  safeDirectory(dir)
  const file=join(dir,alias+'.json')
  assert(lstatSync(file).isFile() && lstatSync(file).nlink===1)
  const {identifier,password}=readJson(file)
  assert.ok(new RegExp('^lab-'+alias+'-[0-9a-f]{10}@local[.]invalid$').test(identifier) && password.length>20)
  return {identifier,password}
}
async function open(alias,mobile){
  const origin=mobile?h5:learnerOrigin
  const context=await localBrowserContext(browser,origin,{viewport:mobile?{width:390,height:844}:{width:1280,height:900},
    reducedMotion:'reduce',hasTouch:mobile},()=>summary.blocked++)
  await context.route('**/*',route=>{
    const req=route.request()
    const url=req.url()
    if(req.method()==='POST' && url.startsWith(api+sessions)){
      const body=req.postDataJSON()
      if(url===api+sessions && /^lab\.practice\.workbook\.[abc][12]\.[1-9]\d?$/.test(body.contentCode)
          && body.mode==='PRACTICE' && body.itemIds?.length===1 && sealed(body))return route.continue()
      if(/^\/asess_[0-9a-f]{32}\/attempts$/.test(url.slice((api+sessions).length))
        && flatChoice(body) && sealed(body))return route.continue()
    }
    return route.fallback()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror',()=>summary.errors++)
  page.on('console',m=>{if(m.type()==='error' && interruptedUrl && m.location().url===interruptedUrl &&
      /net::ERR_INTERNET_DISCONNECTED/.test(m.text())) summary.expectedOfflineNotice=(summary.expectedOfflineNotice??0)+1
    else if(m.type()==='error')summary.errors++
    if(m.type()==='warning')summary.warnings++})
  page.on('response',r=>{
    if(r.status()>=400 && status.length<6)status.push([r.request().method(),r.status(),
      new URL(r.url()).pathname.replace(/\/[a-z0-9_.:-]{16,}/ig,'/:id')])
  })
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'),{waitUntil:'domcontentloaded'})
  const input=page.locator('input[name=identifier]:visible').first()
  await input.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password}=credentials(alias)
  await input.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert.ok(login.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage='shelf'
  await page.goto(origin+(mobile?'/#/pages/learn/learn':'/courses')+'?localOutline=1',{waitUntil:'domcontentloaded'})
  await page.locator('[data-outline-unit]').first().waitFor()
  await page.locator('[data-outline-books]').click()
  return page
}
async function readback(alias,level) {
  stage='readback'
  credentials(alias)
  const marker=lstatSync(join(root,'.runtime/local-accounts',alias+'.registered'))
  assert(marker.isFile() && marker.nlink===1)
  const user=localClient()
  const get=path=>user.call('GET',path)
  const code='lab.practice.workbook.'+level.toLowerCase()+'.1'
  const ids=key.find(x=>x.contentCode===code).content.items.map(item=>item.definition.questionIds[0])
  try {
    await user.start(alias)
    const owner=sha((await get('/iam/principal/me')).principalId)
    const before=" WHERE tenant_id='platform' AND SHA2(principal_id,256)='"+owner+"'"
    const edition=(await get(outline)).version
    const view=await get(outline+'?version='+edition+'&contentCode='+code)
    assert(sealed(view) && view.workbook.lesson.learnerAccess.available)
    assert.deepEqual(view.workbook.primaryQuestions.map(q=>Number(q.questionItemId)),ids)
    const sessionIds=docker('exec',mysql.id,'sh','-ec',
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names assessment_service -e "$1"','--',
      'SELECT session_id FROM b10_assessment_session'+before+" AND content_code='"+code+
      "' AND status='ASSESSED' AND attempt_count=1 AND LEFT(idempotency_key,14)='workbook-open-' ORDER BY session_id;").trim().split(/\s+/)
    assert.equal(sessionIds.length,ids.length)
    const revisions=[]
    for(const id of sessionIds) {
      assert(/^asess_[a-f0-9]{32}$/.test(id))
      const session=await get(sessions+'/'+id)
      assert(sealed(session) && session.items.length===1 && session.pin.contentCode===code &&
        session.pin.contentVersionId===view.workbook.lesson.content.contentVersionId && session.status==='ASSESSED')
      const question=session.items[0].itemId
      const report=await get('/assessment/reports/'+session.reportId+'?include=review')
      assert.equal(report.review.status,'READY')
      assert.equal(report.review.items.length,1)
      const answer=report.review.items[0]
      assert(answer.itemId===question && answer.outcome===(question===ids[0]?'ZERO':'FULL') &&
        answer.explanation?.['zh-CN'] && answer.explanation?.['en-US'])
      revisions.push([question,id,session.reportId,report.attemptId,sha(JSON.stringify(answer))])
    }
    assert.deepEqual(revisions.map(r=>r[0]).sort((a,b)=>a-b),ids)
    const mistakes=(await get('/mastery/mistakes?includeRepairAvailability=true')).items
    assert(mistakes.length===1 && String(mistakes[0].itemId)===String(ids[0]) && mistakes[0].mistakeStatus==='DELAY_VERIFY_D1')
    const today=await get('/learning/today')
    const tasks=today.items.map(i=>[i.itemId,i.practiceTaskId,i.arrangement,i.estimatedMinutes])
    assert(tasks.length)
    assert.deepEqual(sql('learning_service','SELECT COUNT(*) FROM learning_verified_practice'+before+
      " AND practice_kind='TODAY'; SELECT COUNT(*) FROM learning_verified_practice"+before+
      " AND practice_kind='REPAIR' AND settled_at IS NOT NULL; SELECT COUNT(*) FROM learning_practice_signal"+before+';'),[0,1,0])
    const digest=sha(JSON.stringify([edition,view.workbook.lesson.content.contentVersionId,revisions,mistakes[0].mistakeId,today.planId,tasks]))
    return {level,edition,sessionCount:sessionIds.length,correct:ids.length-1,repair:'D1',today:tasks.length,digest}
  } finally {await user.finish()}
}
const within=page=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)
async function curriculum(mobile){
  const alias=priorSetup && !mobile ? extra[0] : 'book-'+randomBytes(5).toString('hex')
  if(priorSetup && !mobile) {
    credentials(alias)
    const marker=lstatSync(join(root,'.runtime/local-accounts',alias+'.registered'))
    assert.ok(marker.isFile() && marker.nlink===1)
  }
  const apiUser=localClient()
  const {call}=apiUser
  stage='create-new-learner'
  assert.equal(JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'15'],{timeout:120000})).result,'PASS')
  try{
    await apiUser.start(alias)
    const principal=(await call('GET','/iam/principal/me')).principalId
    assert.ok(/^[a-f0-9-]{36}$/.test(principal))
    const owner=sha(principal)
    if(stranger) {
      for(const path of [sessions+'/'+stranger.session,'/assessment/reports/'+stranger.report+'?include=review']) {
        await call('GET',path,undefined,[403,404])
        summary.peerDenied++
      }
    }
    const planned=async()=>{
      const today=await call('GET','/learning/today')
      return [today.planId,today.items.map(i=>[i.itemId,i.practiceTaskId,i.arrangement,i.estimatedMinutes])]
    }
    const before=await planned()
    const learning=()=>sql('learning_service',"SELECT COUNT(*) FROM learning_verified_practice WHERE SHA2(principal_id,256)='"+owner
      +"' AND practice_kind='TODAY'; SELECT COUNT(*) FROM learning_practice_signal WHERE SHA2(principal_id,256)='"+owner+"';")
    assert.deepEqual(learning(),[0,0])
    stage='login'
    const page=await open(alias,mobile)
    stage='ordered-levels'
    for(const [level,count] of Object.entries(counts)){
      await page.locator('[data-book-level="'+level+'"]').click()
      const ordered=await page.locator('[data-book-unit]').evaluateAll(rows=>rows.map(r=>r.getAttribute('data-book-unit')))
      assert.deepEqual(ordered,Array.from({length:count},(_,i)=>'lab.practice.workbook.'+level.toLowerCase()+'.'+(i+1)))
    }
    const level=mobile?'C2':'A1'
    const code='lab.practice.workbook.'+level.toLowerCase()+'.1'
    await page.locator('[data-book-level="'+level+'"]').click()
    assert.ok(await within(page))
    const unit=key.find(x=>x.contentCode===code).content
    const ids=unit.items.map(item=>item.definition.questionIds[0])
    const published=await call('GET','/public/content/'+code)
    assert(sealed(published) && !published.primaryQuestions)
    const shell=await call('GET',outline)
    const view=await call('GET',outline+'?version='+shell.version+'&contentCode='+code)
    assert(sealed(view))
    assert.deepEqual(view.workbook.primaryQuestions.map(q=>Number(q.questionItemId)),ids)
    assert.equal(view.workbook.lesson.learnerAccess.available,true)
    stage='reject-missing-and-multiple'
    const rejected=[]
    const refuse=async(route,data,expected)=>{
      const key=randomUUID()
      rejected.push(key)
      await call('POST',route,data,[expected],key)
    }
    const opening={contentCode:code,contentVersionId:view.workbook.lesson.content.contentVersionId,mode:'PRACTICE'}
    await refuse(sessions,opening,410)
    await refuse(sessions,{...opening,itemIds:ids.slice(0,2)},410)
    const owned=" WHERE SHA2(principal_id,256)='"+owner+"'"
    assert.deepEqual(sql('assessment_service','SELECT COUNT(*) FROM b10_assessment_session'+owned+
      " AND content_code='"+code+"';"),[0])
    summary.rejectedOpens=(summary.rejectedOpens??0)+2
    const attemptIds=[],opened=[],digests=[],requests=[]
    const msg=path=>page.waitForResponse(r=>r.url()===api+path && r.request().method()==='POST')
    for(const [i,id] of ids.entries()){
      stage='open-'+i
      const button=i===0?page.locator('[data-book-unit="'+code+'"] [data-book-start]'):page.locator('[data-book-next]')
      const [response]=await Promise.all([msg(sessions),button.click()])
      assert(response.ok())
      const record=await response.json()
      assert(sealed(record))
      const session=record.data
      assert.equal(session.items.length,1)
      assert.equal(session.items[0].itemId,id)
      opened.push(session.sessionId)
      stage='before-answer-'+i
      const question=unit.gradableQuestions.find(q=>q.itemId===id)
      await page.locator('[data-book-stem]').waitFor()
      assert.equal(await page.locator('[data-book-review]').count(),0)
      const submit=page.locator('[data-book-submit]')
      const disabled=await submit.isDisabled()
      if(!disabled)status.push(await submit.evaluate(el=>({tag:el.tagName,
        disabled:el.hasAttribute('disabled'),aria:el.getAttribute('aria-disabled')==='true'})))
      assert.equal(disabled,true)
      assert.equal(session.items[0].stem,question.stem)
      const resumed=await page.evaluate(()=>{
        const key=Object.keys(sessionStorage).find(k=>k.startsWith('workbook.hint.'))
        return key ? JSON.parse(sessionStorage.getItem(key)) : []
      })
      assert.deepEqual(resumed,opened)
      assert.ok(await within(page))
      const choice=session.items[0].options.findIndex(o=>(o.optionId===question.answerRule.correctOption)===(i>0))
      assert(choice>=0)
      if(i===0) {
        stage='reject-malformed'
        const submission={itemId:id,sequence:0,responseType:'CHOICE',selectedOptionIds:[session.items[0].options[choice].optionId]}
        const canonical={...submission,responseDigest:sha(JSON.stringify(submission))}
        const request=entry=>({expectedStateVersion:session.stateVersion,submissionId:'sub_'+session.sessionId,
          submissionDigest:sha(JSON.stringify([entry])),items:[entry]})
        const send=sessions+'/'+session.sessionId+'/attempts'
        await refuse(send,{...request(canonical),submissionDigest:'0'.repeat(64)},400)
        await refuse(send,request({...canonical,responseDigest:'f'.repeat(64)}),400)
        await refuse(send,request({...canonical,response:{responseType:'CHOICE',selectedOptionIds:submission.selectedOptionIds}}),400)
        await refuse(send,request({...canonical,sequence:1}),400)
        await refuse(send,{...request(canonical),unsupported:'unexpected'},400)
        await refuse(send,{...request(canonical),scoreBucket:'FULL'},409)
        const untouched=await call('GET',sessions+'/'+session.sessionId)
        assert(untouched.stateVersion===session.stateVersion && untouched.attemptCount===0 && !untouched.reportId)
        assert.deepEqual(sql('assessment_service','SELECT COUNT(*) FROM b10_assessment_attempt'+owned+
          '; SELECT COUNT(*) FROM b10_assessment_report'+owned+
          "; SELECT COUNT(*) FROM assessment_idempotency WHERE SHA2(subject_id,256)='"+owner+
          "' AND idempotency_key IN ("+rejected.map(k=>"'"+k+"'").join(',')+');'),[0,0,0])
        summary.rejectedSubmissions=(summary.rejectedSubmissions??0)+5
        summary.rejectedScores=(summary.rejectedScores??0)+1
        stage='resume-open'
        await page.reload({waitUntil:'domcontentloaded'})
        await page.locator('[data-book-stem]').waitFor()
        assert.equal(await page.locator('[data-book-review]').count(),0)
        const card=page.locator('[data-book-round]')
        assert(!/local[.]invalid|password|@|accessToken/i.test(await card.innerText()))
        await card.screenshot({path:join(folder,(mobile?'h5':'web')+'-question.png')})
      }
      await page.locator('[data-book-option="'+choice+'"]').click()
      assert.equal(await submit.isEnabled(),true)
      stage='answer-'+i
      const route=sessions+'/'+session.sessionId+'/attempts'
      const [graded]=await Promise.all([msg(route),page.locator('[data-book-submit]').click()])
      const receipt=(await graded.json()).data
      assert(graded.ok())
      assert(flatChoice(graded.request().postDataJSON()))
      assert.equal(receipt.submissionDigest,graded.request().postDataJSON().submissionDigest)
      assert(/^[0-9a-f]{64}$/.test(receipt.submissionDigest))
      digests.push(receipt.submissionDigest)
      summary.flatChoices=(summary.flatChoices??0)+1
      if(!stranger) stranger={session:session.sessionId,report:receipt.reportId}
      assert.equal(receipt.scoreBucket,i?'FULL':'ZERO')
      attemptIds.push(receipt.attemptId)
      const wire=graded.request().postDataJSON(),key=await graded.request().headerValue('idempotency-key')
      assert.equal(key,'workbook-answer-'+session.sessionId)
      const replay=await call('POST',route,wire,[200,201],key)
      assert.equal(replay.attemptId,receipt.attemptId)
      assert.equal(replay.submissionDigest,receipt.submissionDigest)
      summary.replays=(summary.replays??0)+1
      requests.push({wire,key,route})
      if(i===0) {
        const reverse=object=>Object.fromEntries(Object.entries(object).reverse())
        const reordered=reverse({...wire,items:[reverse(wire.items[0])]})
        const same=await call('POST',route,reordered,[200,201],key)
        assert.equal(same.attemptId,receipt.attemptId)
        await call('POST',route,{...wire,submissionId:'sub_'+randomUUID()},[409],key)
        summary.changedBodyRejected=(summary.changedBodyRejected??0)+1
      }
      stage='review-'+i
      await page.locator('[data-book-review]').waitFor()
      if(i===0) {
        if(mode==='--interrupt'){
          stage='interrupt-note'
          interruptedUrl=api+'/assessment/reports/'+receipt.reportId+'?include=review'
          await page.route(url=>url.href===interruptedUrl,route=>{
            assert.equal(route.request().method(),'GET')
            summary.interruptions=(summary.interruptions??0)+1
            return route.abort('internetdisconnected')
          },{times:1})
        }
        await page.reload({waitUntil:'domcontentloaded'})
        if(mode==='--interrupt'){
          await page.locator('[data-book-note-missing]').waitFor()
          assert.equal(await page.locator('[data-book-submit],[data-book-option],[data-book-review]').count(),0)
          await page.locator('[data-book-back]').click()
          await page.locator('[data-book-cancel]').click()
          const [real]=await Promise.all([
            page.waitForResponse(r=>r.url()===interruptedUrl && r.request().method()==='GET'),
            page.locator('[data-book-retry-note]').click()
          ])
          const report=(await real.json()).data
          assert.equal(real.status(),200)
          assert.equal(report.reportId,receipt.reportId)
          assert.equal(report.attemptId,receipt.attemptId)
          assert.equal(report.review.status,'READY')
          assert.equal(summary.interruptions,1)
          summary.ownerReadback=true
        }
        await page.locator('[data-book-review]').waitFor()
        const card=page.locator('[data-book-round]')
        assert(!/local[.]invalid|password|@|accessToken/i.test(await card.innerText()))
        await card.screenshot({path:join(folder,(mobile?'h5':'web')+'-review.png')})
      }
      assert.ok(await within(page))
    }
    stage='score'
    await page.locator('[data-book-score]').waitFor()
    assert.match(await page.locator('[data-book-score]').innerText(),new RegExp((ids.length-1)+'/'+ids.length))
    assert.equal(new Set(attemptIds).size,ids.length)
    assert.equal(new Set(opened).size,ids.length)
    if(mode==='--cross-item'){
      stage='same-owner-cross-item-replay'
      await call('POST',requests[1].route,requests[0].wire,[409],requests[0].key)
      summary.crossItemStatus=apiUser.calls.at(-1).status
    }
    if(mode==='--interrupt'){
      await page.locator('[data-book-back]').click()
      await page.locator('[data-book-discard]').click()
      await page.locator('[data-book-unit]').first().waitFor()
      assert(await page.evaluate(()=>!Object.keys(sessionStorage).some(k=>k.startsWith('workbook.hint.'))))
      const record=await call('GET',sessions+'/'+opened[0])
      assert.equal(record.status,'ASSESSED')
      assert.equal(record.lastAttemptId,attemptIds[0])
      summary.hintCleared=true
    } else await page.locator('[data-book-finish]').click()
    await page.locator('[data-book-close]').click()
    await page.locator('[data-outline-unit]').first().waitFor()
    await page.context().close()
    stage='receipts'
    const prefix=" WHERE SHA2(principal_id,256)='"+owner+"'"
    const work=sql('assessment_service',"SELECT COUNT(*) FROM b10_assessment_session"+prefix
      +" AND content_code='"+code+"' AND status='ASSESSED' AND mode='PRACTICE' AND attempt_count=1;"
      +"SELECT COUNT(*) FROM b10_assessment_attempt"+prefix+" AND status='ASSESSED' AND item_count=1;"
      +"SELECT COUNT(*) FROM b10_assessment_report"+prefix+";"
      +"SELECT COUNT(*) FROM assessment_mistake WHERE SHA2(subject_id,256)='"+owner+"' AND wrong_count=1 AND item_id="+ids[0]+";"
      +"SELECT COUNT(*) FROM assessment_outbox_event WHERE event_name='assessment.item.assessed.v2' AND SHA2(payload_json->>'$.actorId',256)='"+owner+"';")
    assert.deepEqual(work,[ids.length,ids.length,ids.length,1,ids.length])
    assert.deepEqual(sql('assessment_service','SELECT COUNT(DISTINCT submission_digest) FROM b10_assessment_attempt'+prefix+
      ' AND submission_digest IN ('+digests.map(value=>"'"+value+"'").join(',')+');'),[ids.length])
    assert.deepEqual(await planned(),before)
    assert.deepEqual(learning(),[0,0])
    const mistakes=async()=>(await call('GET','/mastery/mistakes?includeRepairAvailability=true')).items
    stage='mistakes'
    const book=await mistakes()
    assert.equal(book.length,1)
    assert.equal(String(book[0].itemId),String(ids[0]))
    assert.equal(book[0].variantStatus,'AVAILABLE')
    const repair='/learning/practice/repair/'+book[0].mistakeId
    stage='repair'
    const assignment=await call('POST',repair+'/open',{})
    assert(assignment.sessionId && !opened.includes(assignment.sessionId))
    assert(unit.items[0].definition.questionIds.slice(1).includes(assignment.question.itemId))
    const variant=unit.gradableQuestions.find(q=>q.itemId===assignment.question.itemId)
    assert.equal(variant.stem,assignment.question.stem)
    const ref=assignment.completion.completionFactRef
    const fixed=await call('POST',sessions+'/'+assignment.sessionId+'/attempts',{
      expectedStateVersion:assignment.stateVersion,submissionId:'sub_'+ref,items:[{
        itemId:assignment.question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[variant.answerRule.correctOption]}}]
    },[200,201],'answer-'+ref)
    assert.equal(fixed.scoreBucket,'FULL')
    const settle=()=>call('POST',repair+'/complete',assignment.completion,[200],'settle-'+ref)
    const first=await settle(),again=await settle()
    assert(!first.replayed && again.replayed && first.completedAt===again.completedAt)
    assert.equal(first.repairProgress.workflowState,'DELAY_VERIFY_D1')
    const current=await mistakes()
    assert.equal(current.length,1)
    assert.equal(current[0].mistakeStatus,'DELAY_VERIFY_D1')
    assert.deepEqual(sql('learning_service',"SELECT COUNT(*) FROM learning_verified_practice"+prefix+
      " AND practice_kind='REPAIR' AND settled_at IS NOT NULL AND question_item_id="+assignment.question.itemId+";"),[1])
    assert.deepEqual(await planned(),before)
    assert.deepEqual(learning(),[0,0])
    summary.pages.push({app:mobile?'h5':'web',catalog:181,questions:ids.length,correct:ids.length-1,
      reviewed:ids.length,uniqueAttempts:work[1],events:work[4],newMistakes:1,repair:'D1',todayUnchanged:true})
  } catch(error) {
    const last=apiUser.calls.at(-1)
    if(last)status.push({api:last.method,status:last.status,code:last.code})
    throw error
  } finally {await apiUser.finish()}
}

try {
  if(readOnly) {
    const web=await readback(extra[0],'A1'),h5=await readback(extra[1],'C2')
    console.log(JSON.stringify({result:'PASS',mode,web,h5}))
  } else {
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
  if(mode!=='--h5')await curriculum(false)
  if(!['--web','--interrupt','--cross-item'].includes(mode))await curriculum(true)
  if(mode==='--verify')assert.equal(summary.peerDenied,2)
  if(mode==='--cross-item')assert.equal(summary.crossItemStatus,409)
  assert.deepEqual([summary.blocked,summary.warnings,summary.errors],[0,0,0])
  console.log(JSON.stringify({result:'PASS',...summary}))
  }
} catch(e) {
  const line=e.stack?.split('\n').find(s=>s.includes('local-workbook-browser.mjs:'))?.match(/:(\d+):\d+\)?$/)?.[1]
  console.error(JSON.stringify({result:'FAIL',stage,line,status,name:e.name,...summary}))
  process.exitCode=1
} finally {await browser?.close()}
