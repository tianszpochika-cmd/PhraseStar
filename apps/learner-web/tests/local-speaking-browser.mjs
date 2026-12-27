// L48. Native MediaRecorder and HTML audio replay, fake browser input only.
// No recording, selector contents, request body, account, or token goes to the logs.
import assert from 'node:assert/strict'
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { lstatSync,mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { gatewayOrigin, learnerOrigin, localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { localBrowserContext, loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { root,checkDocker,containers,docker,readJson,safeDirectory,run } from '../../../scripts/dev/windows/local.mjs'

const [mode,saved,...extra]=process.argv.slice(2)
const appearance=mode==='--appearance'
const review=mode==='--readback'||appearance
const fixture=review?saved:'speak-'+randomBytes(5).toString('hex')
assert.ok(!extra.length && /^speak-[0-9a-f]{10}$/.test(fixture) && (review || mode==='--verify' && !saved))
const actor=localClient()
const route='/assessment/local-skills'
const api=gatewayOrigin+'/api/v1'+route
const {host,services}=readJson(join(root,'config/local-ports.json'))
const mobileOrigin='http://'+host+':'+services['mobile-h5-dev'].port
assert.equal(learnerOrigin,'http://127.0.0.1:18180')
assert.equal(mobileOrigin,'http://127.0.0.1:18183')
const dir=join(root,'.runtime')
safeDirectory(dir)
const pack=join(dir,'local-practice/local-listening.json')
if(!review){
  assert(lstatSync(pack).isFile() && lstatSync(pack).nlink===1)
  assert.equal(readJson(pack).version,'local-listening-v1')
}
checkDocker()
const mysql=containers(['mysql']).mysql
assert(mysql?.healthy)
const proof=mkdtempSync(join(dir,'l48-speech-'))
const summary={fixture,mode,evidence:proof.slice(proof.lastIndexOf('l48-speech-')),
  mic:review?'not-used':'synthetic-input',blocked:0,errors:0,warnings:0,posts:0,replays:0,refused:0}
const exercises=[
  {action:'REPEAT',exerciseIndex:0,reflection:'again'},
  {action:'SHADOW',exerciseIndex:1,reflection:'done'},
]
const digest=v=>createHash('sha256').update(v).digest('hex')
const statuses=[]
const receipts=[]
let stage='prepare',browser
function credentials(){
  const directory=join(dir,'local-accounts')
  safeDirectory(directory)
  for(const suffix of ['.registered','.json']){
    const file=lstatSync(join(directory,fixture+suffix))
    assert(file.isFile() && file.nlink===1 && file.size<4096)
  }
  const {identifier,password}=readJson(join(directory,fixture+'.json'))
  assert(new RegExp('^lab-'+fixture+'-[0-9a-f]{10}@local[.]invalid$').test(identifier) && password?.length>20)
  return {identifier,password}
}
function exact(row,keys){
  return !!row && !Array.isArray(row) && typeof row==='object' && Object.keys(row).length===keys.length &&
    keys.every(key=>Object.hasOwn(row,key))
}
function validCommand(body) {
  const expected=exercises[body?.expectedRevision]
  return !review && expected && exact(body,['action','exerciseIndex','reflection','expectedRevision']) &&
    body.action===expected.action && body.exerciseIndex===expected.exerciseIndex && body.reflection===expected.reflection
}
function checkState(state,count){
  assert(state.revision===count && !state.active && !state.unlocked && state.history?.length===0)
  if(!count)assert(!(state.speaking?.length))
  else {
    assert.equal(state.speaking.length,count)
    for(const [index,row] of [...state.speaking].reverse().entries()){
      const activity=exercises[index]
      assert(exact(row,['activity','attemptId','exerciseIndex','reflection','completedAt','materialVersion']))
      assert(/^skill_[0-9a-f]{32}$/.test(row.attemptId) && row.activity===activity.action &&
        row.materialVersion==='local-skills-v1' && row.exerciseIndex===activity.exerciseIndex &&
        row.reflection===activity.reflection && Number.isSafeInteger(row.completedAt) && row.completedAt>0)
      if(receipts[index])assert(row.attemptId===receipts[index].attemptId)
    }
    assert.equal(new Set(state.speaking.map(row=>row.attemptId)).size,count)
  }
}
function progress(state) {
  assert.deepEqual(state.progress.speaking,{repeat:1,shadow:1,again:1})
  for(const field of ['exams','writings','dictations','expired','repairs'])assert.equal(state.progress[field],0)
  assert.equal(state.progress.mistakes.length,0)
  assert.equal(state.progress.skills.reduce((n,s)=>n+s.total,0),0)
  assert(!state.active && !state.unlocked && state.history.length===0 && state.revision===2)
}
async function pageFor(mobile,count) {
  const origin=mobile?mobileOrigin:learnerOrigin
  const context=await localBrowserContext(browser,origin,{
    viewport:mobile?{width:390,height:844}:{width:1280,height:900},hasTouch:mobile,reducedMotion:'reduce'
  },()=>summary.blocked++)
  await context.route('**/*',route=>{
    const req=route.request()
    if(req.url()===api && req.method()==='POST') {
      let body
      try {body=req.postDataJSON()} catch {/* non-JSON data must remain blocked */}
      if(validCommand(body) && body.expectedRevision===summary.posts) {
        summary.posts++
        return route.continue()
      }
    }
    return route.fallback()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror',()=>summary.errors++)
  page.on('console',entry=>{if(entry.type()==='warning')summary.warnings++;if(entry.type()==='error')summary.errors++})
  page.on('response',r=>{if(r.status()>=400 && statuses.length<8)statuses.push([r.request().method(),r.status()])})
  stage=mobile?'login-h5':'login-web'
  const preferences=appearance?'?uiLocale=en-US&theme='+(mobile?'high-contrast':'dark'):''
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login')+preferences,{waitUntil:'domcontentloaded'})
  const user=page.locator('input[name=identifier]:visible').first()
  await user.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password}=credentials()
  await user.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [signed]=await Promise.all([
    page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()
  ])
  assert(signed.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage=mobile?'skills-h5':'skills-web'
  await page.goto(origin+(mobile?'/#/pages/not-open/not-open?feature=listening&localPractice=1':'/listening?localPractice=1'),
    {waitUntil:'domcontentloaded'})
  await page.locator('[data-skills-mode=speak]').click()
  await locked(page)
  const [loaded]=await Promise.all([page.waitForResponse(isRead),page.locator('[data-skills-toggle]').click()])
  assert.equal(loaded.status(),200)
  checkState((await loaded.json()).data,count)
  await page.locator('[data-skills-history]').waitFor()
  await entries(page,count)
  await locked(page)
  return page
}
const isRead=r=>r.url()===api && r.request().method()==='GET'
const isWrite=r=>r.url()===api && r.request().method()==='POST'
async function locked(page) {
  for(const name of ['done','again']){
    const field=page.locator('[data-speak-'+name+']')
    assert(await field.count()===0 || await field.evaluate(el=>el.hidden||el.hasAttribute('disabled')||el.getAttribute('aria-disabled')==='true'))
  }
}
async function entries(page,count) {
  await page.waitForFunction(n=>document.querySelectorAll('[data-speak-entry]').length===n,count)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
}
async function replay(page,interrupted=false) {
  const button=page.locator('[data-skills-replay]')
  const before=await button.innerText()
  await button.click()
  await page.waitForFunction(label=>document.querySelector('[data-skills-replay]')?.innerText!==label,before)
  if(interrupted) {
    await locked(page)
    await button.click()
  }
  await page.waitForFunction(label=>document.querySelector('[data-skills-replay]')?.innerText===label,before)
}
async function practice(page,index) {
  const profile=exercises[index],shadow=profile.action==='SHADOW'
  stage='audio-'+profile.action
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-skills-pack]').click()])
  await chooser.setFiles(pack)
  const player=page.locator('[data-skills-play]')
  await player.waitFor()
  if(shadow){
    await page.locator('[data-local-practice] uni-button,[data-local-practice] button')
      .filter({hasText:/^\s*2\s*$/}).first().click()
    await player.waitFor()
  }
  const paused=await player.innerText()
  stage='record-'+profile.action
  if(!shadow) {
    await player.click()
    await page.waitForFunction(label=>document.querySelector('[data-skills-play]')?.innerText!==label,paused)
    await page.waitForFunction(label=>document.querySelector('[data-skills-play]')?.innerText===label,paused)
  }
  await page.locator(shadow?'[data-skills-shadow]':'[data-skills-record]').click()
  await page.locator('[data-skills-live=true]').waitFor()
  if(shadow)await page.waitForFunction(label=>document.querySelector('[data-skills-play]')?.innerText!==label,paused)
  await wait(1250)
  await page.locator('[data-skills-stop]').click()
  await page.locator('[data-skills-replay]').waitFor()
  await locked(page)
  stage='partial-replay-'+profile.action
  await replay(page,true)
  await wait(200)
  await locked(page)
  assert.equal(summary.posts,index)
  stage='full-replay-'+profile.action
  await replay(page)
  const choice=page.locator('[data-speak-'+profile.reflection+']')
  await choice.waitFor()
  assert.equal(summary.posts,index)
  stage='save-'+profile.action
  const [write,read]=await Promise.all([page.waitForResponse(isWrite),page.waitForResponse(isRead),choice.click()])
  assert.equal(write.status(),200)
  const request=write.request()
  const key=await request.headerValue('idempotency-key')
  assert.match(key,/^[a-f0-9-]{36}$/)
  const command=request.postDataJSON()
  assert.deepEqual(command,{...profile,expectedRevision:index})
  const receipt=(await write.json()).data
  assert.equal(receipt.revision,index+1)
  receipts.push({key,command,...receipt})
  checkState((await read.json()).data,index+1)
  await entries(page,index+1)
  await page.locator('[data-speak-saved]').waitFor()
  await locked(page)
  if(await page.locator('[data-skills-replay]').count()){
    await replay(page)
    await locked(page)
    await page.locator('[data-skills-erase]').click()
    await page.locator('[data-skills-replay]').waitFor({state:'hidden'})
  }
  assert.equal(summary.posts,index+1)
}
async function checkReport(page,mobile) {
  stage=mobile?'h5-report':'web-report'
  const path=mobile?mobileOrigin+'/#/pages/b10-report/b10-report?view=daily&localPractice=1'
    :learnerOrigin+'/b2/report?localPractice=1'
  const [result]=await Promise.all([page.waitForResponse(r=>r.url()===api+'?include=progress' && r.request().method()==='GET'),
    page.goto(path,{waitUntil:'domcontentloaded'})])
  progress((await result.json()).data)
  const card=page.locator('[data-speak-summary]')
  await card.waitFor()
  assert.deepEqual((await card.innerText()).match(/\d+/g),['1','1','1'])
  if(appearance) {
    const theme=mobile?'high-contrast':'dark'
    assert.equal(await page.locator('html').getAttribute('data-theme'),theme)
    const summaryText=await card.innerText()
    for(const label of ['Repeat self-checks','Shadowing self-checks','Marked for more practice'])assert(summaryText.includes(label))
    const widths=mobile?[320,375,390]:[768,1024,1280]
    for (const width of widths) {
      await page.setViewportSize({width,height:900})
      await page.evaluate(()=>document.fonts.ready.then(()=>undefined))
      assert(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1))
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      await card.screenshot({path:join(proof,theme+'-'+width+'.png')})
    }
    summary[theme]=widths
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await card.screenshot({path:join(proof,(mobile?'h5':'web')+'-summary.png')})
}
async function crossRead(page) {
  const [response]=await Promise.all([page.waitForResponse(isRead),page.locator('[data-skills-refresh]').click()])
  checkState((await response.json()).data,2)
  await entries(page,2)
  const node=page.locator('[data-skills-history]')
  assert(!/local[.]invalid|@|token/i.test(await node.innerText()))
  const rows=await node.locator('[data-speak-entry]').allInnerTexts()
  assert.match(rows[0],/读得顺畅|It felt natural/)
  assert.match(rows[1],/还想再练|Practise again/)
  await node.screenshot({path:join(proof,'history.png')})
}

const sql=(name,query)=>docker('exec',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --skip-column-names --batch "$1" -e "$2"',
  '--',name,query).trim().split(/\s+/).map(Number)
async function audit() {
  stage='owner-readback'
  const {call}=actor
  const principal=(await call('GET','/iam/principal/me')).principalId
  assert(/^[a-f0-9-]{36}$/.test(principal))
  const current=await call('GET',route)
  checkState(current,2)
  assert(!JSON.stringify(current).match(/data:audio|base64|audio\/|accessToken|recording|transcript|scoreBucket|durationMs/i))
  progress(await call('GET',route+'?include=progress'))
  assert.deepEqual(await call('GET',route),current)
  stage='database'
  const owner=digest(principal)
  const where=" WHERE tenant_id='platform' AND SHA2(principal_id,256)='"+owner+"'"
  const events=sql('assessment_service',
    "SELECT COUNT(*), SUM(JSON_LENGTH(result_json)=6 AND activity IN ('REPEAT','SHADOW') "+
    "AND material_version='local-skills-v1' AND JSON_UNQUOTE(JSON_EXTRACT(result_json,'$.attemptId'))=attempt_id "+
    "AND JSON_UNQUOTE(JSON_EXTRACT(result_json,'$.materialVersion'))=material_version "+
    "AND JSON_UNQUOTE(JSON_EXTRACT(result_json,'$.activity'))=activity "+
    "AND JSON_UNQUOTE(JSON_EXTRACT(result_json,'$.completedAt'))=completed_ms "+
    "AND JSON_UNQUOTE(JSON_EXTRACT(result_json,'$.exerciseIndex'))=revision-1 "+
    "AND JSON_UNQUOTE(JSON_EXTRACT(result_json,'$.reflection'))=IF(activity='REPEAT','again','done')) "+
    "FROM assessment_local_skill_attempt"+where+"; SELECT revision FROM assessment_local_skill_state"+where+"; "+
    "SELECT COUNT(*) FROM assessment_idempotency WHERE tenant_id='platform' AND SHA2(subject_id,256)='"+owner+
    "' AND operation='LOCAL_SKILLS_V1'; SELECT COUNT(*) FROM assessment_outbox_event WHERE aggregate_id IN "+
    "(SELECT attempt_id FROM assessment_local_skill_attempt"+where+");")
  assert.deepEqual(events,[2,2,2,2,0])
  assert.deepEqual(sql('learning_service','SELECT COUNT(*) FROM learning_verified_practice'+where+
    '; SELECT COUNT(*) FROM learning_practice_signal'+where+';'),[0,0])
  summary.rows=events[0]
  summary.outbox=events[4]
  summary.studyWrites=0
  summary.digest=digest(JSON.stringify(current.speaking.map(e=>[e.attemptId,e.completedAt,e.activity,e.exerciseIndex,e.reflection,e.materialVersion])))
}
async function replayCommands() {
  stage='idempotent-replay'
  for(const receipt of receipts) {
    const {attemptId,revision,key,command}=receipt
    const replay=await actor.call('POST',route,command,[200],key)
    assert(replay.attemptId===attemptId && replay.revision===revision)
    summary.replays++
    await actor.call('POST',route,{...command,reflection:command.reflection==='done'?'again':'done'},[409],key)
    await actor.call('POST',route,command,[409])
    summary.refused+=2
  }
  stage='rejected-private-data'
  // Invalid synthetic sentinels only. The browser never provides any recording to this process.
  for(const invalid of [{audio:'not-a-recording'},{recording:'forbidden'},{text:'not a transcript'},
      {score:100},{durationMs:1000},{exerciseIndex:3},{reflection:'perfect'}]) {
    await actor.call('POST',route,{...exercises[0],expectedRevision:2,...invalid},[422])
    summary.refused++
  }
}
try {
  if(!review){
    assert.equal(JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',fixture,'15'],{timeout:120000})).result,'PASS')
  }
  credentials()
  await actor.call('GET',route,undefined,[401])
  await actor.start(fixture)
  checkState(await actor.call('GET',route),review?2:0)
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
  const web=await pageFor(false,review?2:0)
  if(!review)await practice(web,0)
  const h5=await pageFor(true,review?2:1)
  if(!review)await practice(h5,1)
  stage='cross-read'
  await crossRead(web)
  await checkReport(h5,true)
  await checkReport(web,false)
  await browser.close()
  browser=undefined
  assert.equal(summary.posts,review?0:2)
  assert.deepEqual([summary.blocked,summary.errors,summary.warnings],[0,0,0])
  if(!review)await replayCommands()
  await audit()
  console.log(JSON.stringify({result:'PASS',...summary}))
} catch(error) {
  const line=error.stack?.split('\n').find(s=>s.includes('local-speaking-browser.mjs:'))?.match(/:(\d+):\d+\)?$/)?.[1]
  const apiCall=actor.calls.at(-1)
  console.error(JSON.stringify({result:'FAIL',...summary,stage,line,name:error.name,statuses,
    recentStatus:apiCall?.status,code:apiCall?.code}))
  process.exitCode=1
} finally {
  await browser?.close()
  await actor.finish()
}
