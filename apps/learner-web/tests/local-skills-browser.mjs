// L14. Real loopback account training. Only synthetic users and the local speech fixture are used.
import assert from 'node:assert/strict'
import { createHash, randomBytes, X509Certificate, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { gatewayOrigin, learnerOrigin, localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { localBrowserContext, loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { root, checkDocker, containers, run, readJson, safeDirectory } from '../../../scripts/dev/windows/local.mjs'

assert.ok(['--verify','--account-only','--readback','--read-timeout','--verify-timeout','--report-only'].includes(process.argv[2]),
  'Opt in with --verify on the synthetic Windows stack only')
const scope = process.argv[2] === '--verify' ? 'ALL_SKILLS' : 'ACCOUNT_WITHOUT_PHONETICS'
assert.ok(process.argv.length <= 4 && (!process.argv[3] || /^skills-[0-9a-f]{10}$/.test(process.argv[3])))
checkDocker()
const mysql = containers(['mysql']).mysql
assert.ok(mysql?.healthy)
const ports = readJson(join(root,'config/local-ports.json'))
const h5Origin = 'http://' + ports.host + ':' + ports.services['mobile-h5-dev'].port
assert.equal(learnerOrigin,'http://127.0.0.1:18180')
assert.equal(h5Origin,'http://127.0.0.1:18183')
const asset = join(root,'.runtime','local-practice','local-listening.json')
assert.ok(lstatSync(asset).isFile() && readJson(asset).version === 'local-listening-v1')
const account = process.argv[3] ?? 'skills-' + randomBytes(5).toString('hex')
const route = '/assessment/local-skills'
const api = gatewayOrigin + '/api/v1' + route
const output = mkdtempSync(join(tmpdir(),'local-skills-'))
const counters = {errors:0,warnings:0,blocked:0,posts:0,phonemes:0,voice:'not-tested',syntheticRecording:false}
let stage = 'setup'
const failures = []
const fixture = localClient()
const other = localClient()
let browser
function credentials() {
  const dir = join(root,'.runtime','local-accounts')
  safeDirectory(dir)
  const path = join(dir,account + '.json')
  const stats = lstatSync(path)
  assert.ok(stats.isFile() && stats.nlink === 1 && stats.size < 4096)
  const {identifier,password} = readJson(path)
  assert.ok(new RegExp('^lab-' + account + '-[0-9a-f]{10}@local[.]invalid$').test(identifier)
    && typeof password === 'string' && password.length > 20)
  return {identifier,password}
}

async function readback(timeout) {
  assert.ok(process.argv[3] || process.argv[2]==='--verify-timeout','A previous synthetic --verify fixture is required')
  credentials()
  try {
    await fixture.start(account)
    const {principalId} = await fixture.call('GET','/iam/principal/me')
    assert.ok(/^[a-f0-9-]{36}$/.test(principalId))
    const state = await fixture.call('GET',route)
    assert.equal(state.active,undefined)
    const exams = state.history.filter(row => row.total === 4)
    assert.deepEqual(exams.map(row => row.activity),timeout ? ['CET4'] : ['CET6','checkpoint','CET4'])
    assert.deepEqual(exams.map(row => row.correct),timeout ? [1] : [4,4,3])
    assert.equal(exams.every(row => row.expired === timeout && row.review.length === 4),true)
    assert.equal(state.unlocked,!timeout)
    assert.equal(state.history.filter(row => row.activity === 'DICTATION' && row.matched).length,1)
    assert.equal(state.history.filter(row => row.activity === 'WRITING' && row.matched && row.reflection === 'done').length,1)
    const input = "SELECT COUNT(*), COUNT(DISTINCT a.attempt_id), COUNT(e.event_id) FROM assessment_local_skill_attempt a " +
      "LEFT JOIN assessment_outbox_event e ON e.aggregate_id=a.attempt_id AND e.event_name='learning.practice.completed.v1' " +
      "AND e.status='RECORDED' WHERE a.tenant_id='platform' AND a.principal_id='" + principalId + "' AND a.activity<>'REPAIR';"
    const stored = run('docker',['exec','-i',mysql.id,'sh','-ec',
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 assessment_service'],{input})
    const counts = stored.split('\t').map(Number)
    assert.deepEqual(counts,[state.history.length,state.history.length,exams.length])
    if(timeout) {
      const {progress}=await fixture.call('GET',route+'?include=progress')
      assert.equal(progress.expired,1)
      assert.equal(progress.exams,0)
      assert.deepEqual(progress.skills,[])
      assert.deepEqual(progress.mistakes,[])
    }
    return {result:'PASS',scope:'READBACK',timeout,activities:counts[0],events:counts[2],history:exams.map(r => r.correct)}
  } finally { await fixture.finish() }
}

if(process.argv[2]==='--verify-timeout') {
  assert.equal(process.argv.length,3,'The timeout drill uses a new synthetic account')
  try {
    await fixture.start(account)
    await fixture.qualify()
    const write=(body,expectedRevision)=>fixture.call('POST',route,{...body,expectedRevision})
    await write({action:'DICTATION',exerciseIndex:0,text:'Could we move our meeting to Friday?'},0)
    await write({action:'WRITING',exerciseIndex:0,text:'Can we reschedule the meeting?',reflection:'done'},1)
    const {attemptId}=await write({action:'START',paper:'CET4'},2)
    await write({action:'CHOOSE',attemptId,question:0,option:1},3)
    await write({action:'CHOOSE',attemptId,question:1,option:2},4)
    const {active}=await fixture.call('GET',route)
    assert.ok(active.remainingMs>0 && active.remainingMs<=180000 && active.attemptId===attemptId)
    await wait(active.remainingMs+120)
    const key=randomUUID()
    const submit=()=>fixture.call('POST',route,{action:'SUBMIT',attemptId,expectedRevision:5},[200,409],key)
    await Promise.all([submit(),submit()])
    const statuses=fixture.calls.slice(-2).map(r=>r.status)
    assert.equal(statuses[0],statuses[1])
    await fixture.finish()
    const proof=await readback(true)
    console.log(JSON.stringify({...proof,scope:'NATURAL_TIMEOUT',fixture:account,statuses,noFalseMistake:true}))
  } catch(error) {
    console.error(JSON.stringify({result:'FAIL',scope:'NATURAL_TIMEOUT',fixture:account,error:error.name,
      line:error.stack?.split('\n').find(line=>line.includes('local-skills-browser.mjs:'))}))
    process.exitCode=1
  } finally { await fixture.finish() }
  process.exit(process.exitCode??0)
}

if (['--readback','--read-timeout'].includes(process.argv[2])) {
  try { console.log(JSON.stringify(await readback(process.argv[2] === '--read-timeout'))) }
  catch (error) {
    console.error(JSON.stringify({result:'FAIL',scope:'READBACK',error:error.name,
      line:error.stack?.split('\n').find(line => line.includes('local-skills-browser.mjs:'))}))
    process.exitCode = 1
  }
  process.exit(process.exitCode ?? 0)
}

async function open(mobile,reportOnly=false) {
  const origin = mobile ? h5Origin : learnerOrigin
  const context = await localBrowserContext(browser,origin,{
    viewport: mobile ? {width:390,height:844} : {width:1280,height:860},
    hasTouch:mobile,reducedMotion:'reduce',
  },() => counters.blocked++)
  await context.route('**/*',route => {
    const request = route.request()
    if (!reportOnly && request.method() === 'POST' && request.url() === api
      && !/password|identifier|token|principal|owner|score|correct|recording/i.test(request.postData() ?? '')) {
      counters.posts++
      return route.continue()
    }
    return route.fallback()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror',() => counters.errors++)
  page.on('console',entry => {
    if (entry.type() === 'error') counters.errors++
    if (entry.type() === 'warning') counters.warnings++
  })
  page.on('response',response => {
    const location = new URL(response.url())
    if (response.status() >= 400 && failures.length < 8 && [gatewayOrigin,origin].includes(location.origin)) {
      failures.push({status:response.status(),page:mobile?'h5':'web',method:response.request().method(),
        path:location.pathname.replace(/\/[a-z0-9_.:-]{20,}/gi,'/:id')})
    }
  })
  stage = mobile ? 'h5-login' : 'web-login'
  await page.goto(origin + (mobile ? '/#/pages/login/login' : '/login'),{waitUntil:'domcontentloaded'})
  const input = page.locator('input[name=identifier]:visible').first()
  await input.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password} = credentials()
  await input.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [signed] = await Promise.all([
    page.waitForResponse(r => r.url() === loginUrl && r.request().method() === 'POST'),
    page.locator(mobile ? '.login-submit' : 'button[type=submit]').first().click(),
  ])
  assert.ok(signed.ok())
  await page.waitForFunction(() => !location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  if(reportOnly) return page
  stage = mobile ? 'h5-entry' : 'web-entry'
  const url = origin + (mobile ? '/#/pages/not-open/not-open?feature=listening&localPractice=1' : '/listening?localPractice=1')
  await page.goto(url,{waitUntil:'domcontentloaded'})
  try { await page.locator('[data-skills-toggle]').waitFor() }
  catch (error) {
    failures.push({notOpen:await page.locator('[data-not-open]').count(),
      practice:await page.locator('[data-local-practice]').count(),
      onRequestedRoute:page.url().includes('localPractice=1'),
      text:(await page.locator('body').innerText()).length})
    throw error
  }
  assert.ok(page.url().includes('localPractice=1') && (await page.title()).trim())
  assert.equal(await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(),0)
  await connect(page)
  return page
}

async function connect(page) {
  const [loaded] = await Promise.all([
    page.waitForResponse(r => r.url() === api && r.request().method() === 'GET'),
    page.locator('[data-skills-toggle]').click(),
  ])
  assert.equal(loaded.status(),200)
  await page.locator('[data-skills-history]').waitFor()
  assert.ok(!JSON.stringify((await loaded.json()).data.active ?? {}).includes('"reference"'))
}

async function act(page,selector) {
  const [write,read] = await Promise.all([
    page.waitForResponse(r => r.url() === api && r.request().method() === 'POST'),
    page.waitForResponse(r => r.url() === api && r.request().method() === 'GET'),
    page.locator(selector).click(),
  ])
  assert.equal(write.status(),200)
  assert.equal(read.status(),200)
  const state = (await read.json()).data
  assert.equal((await write.json()).data.revision,state.revision)
  assert.ok(!JSON.stringify(state.active ?? {}).includes('"reference"'))
  await page.locator('[data-skills-refresh]:not([disabled]):not([aria-disabled="true"])').waitFor()
  return state
}

async function screenshot(page,name,control) {
  await page.locator(control).first().scrollIntoViewIfNeeded()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.screenshot({path:join(output,name + '.png')})
}

const progressUrl=api+'?include=progress'
const repairSelector='[data-repair="CET4-3"]'
const progressResponse=reply=>reply.url()===progressUrl && reply.request().method()==='GET'
async function report(page,mobile,state) {
  stage=mobile?'h5-report':'web-report'
  const target=mobile?h5Origin+'/#/pages/b10-report/b10-report?view=daily&localPractice=1'
    :learnerOrigin+'/b2/report?localPractice=1'
  const refresh=mobile && page.url().includes('/pages/b10-report/') && state==='DELAY_VERIFY_D1'
  const [response]=await Promise.all([page.waitForResponse(progressResponse),
    refresh ? page.locator('[data-skill-progress-refresh]').click()
      : page.goto(target,{waitUntil:'domcontentloaded'})])
  assert.equal(response.status(),200)
  const snapshot=(await response.json()).data
  assert.deepEqual(snapshot.history,[])
  assert.ok(!/reference|answerRule|rulePin|materialPin|principal|submittedText/.test(JSON.stringify(snapshot)))
  const value=snapshot.progress
  assert.equal(value.exams,3)
  assert.equal(value.writings,1)
  assert.equal(value.dictations,1)
  assert.equal(value.expired,0)
  assert.equal(value.skills.length,9)
  assert.equal(value.skills.reduce((sum,skill)=>sum+skill.total,0),12)
  assert.equal(value.skills.reduce((sum,skill)=>sum+skill.correct,0),11)
  assert.equal(value.mistakes.length,1)
  assert.equal(value.mistakes[0].state,state)
  assert.equal(value.mistakes[0].skill,'grammar')
  await page.locator(repairSelector+'[data-repair-state="'+state+'"]').waitFor()
  assert.equal(await page.locator('[data-repair-submit]').count(),0)
  assert.equal(await page.locator('[data-repair-stem]').count(),0)
  const header=page.locator('#private-report-page .mobile-topbar.ios-nav')
  if(mobile) await page.locator('[data-skill-progress]').evaluate(node=>node.scrollIntoView({block:'start',behavior:'instant'}))
  const before=mobile?await header.screenshot({animations:'disabled'}):null
  const start=mobile?(await page.locator(repairSelector).boundingBox())?.y:0
  await page.locator(repairSelector).evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}))
  if(mobile) {
    const nav=await header.evaluate(node=>{
      const layer=getComputedStyle(node,'::before')
      const title=node.querySelector('.mobile-nav-title').getBoundingClientRect()
      const top=document.elementFromPoint(title.left+title.width/2,title.top+title.height/2)
      return {opacity:Number(layer.opacity),colour:layer.backgroundColor,animation:layer.animationName,
        topmost:node.contains(top),visible:title.top>=0 && title.bottom<=innerHeight}
    })
    counters.nav=nav
    await page.screenshot({path:join(output,'h5-scrolled.png'),animations:'disabled'})
    assert.equal(nav.opacity,1)
    assert.equal(nav.animation,'none')
    assert.ok(nav.topmost && nav.visible && /^rgb\(/.test(nav.colour))
    assert.ok(start>(await page.locator(repairSelector).boundingBox()).y+100)
    const after=await header.screenshot({animations:'disabled'})
    assert.ok(before.equals(after),'The opaque bar must hide the changing text behind the title')
    counters.stickyHeader='opaque-stable'
  }
  await screenshot(page,stage,repairSelector)
  return snapshot
}

async function verifyRepairs(h5,primary) {
  // The original run already performs 22 writes and companion reads. Respect the gateway window.
  stage='pause-between-skills-and-repairs'
  await wait(65000)
  const before=await report(h5,true,'PENDING_RETRY')
  const due=before.progress.mistakes[0]
  assert.equal(due.exercise.skill,'grammar')
  assert.notEqual(due.exercise.stem,primary.review[3].stem)
  assert.ok(due.due && due.exercise.options.includes('where') && due.variantRef)
  const practice=await open(false)
  stage='real-variant'
  const unit=practice.locator(repairSelector)
  await unit.locator('[data-repair-stem]').waitFor()
  assert.equal(await unit.locator('[data-repair-stem]').innerText(),due.exercise.stem)
  const option=due.exercise.options.indexOf('where')
  await unit.locator('[data-repair-option="'+option+'"]').click()
  await unit.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}))
  await screenshot(practice,'distinct-variant',repairSelector)
  const [sent,reviewed]=await Promise.all([
    practice.waitForResponse(r=>r.url()===api && r.request().method()==='POST').then(reply=>{assert.ok(reply.ok());return reply}),
    practice.waitForResponse(progressResponse),
    unit.locator('[data-repair-submit]').click(),
  ])
  const after=(await reviewed.json()).data
  const request=sent.request()
  const key=await request.headerValue('idempotency-key')
  const command=request.postDataJSON()
  assert.equal(after.revision,before.revision+1)
  assert.equal(after.progress.repairs,1)
  assert.equal(after.progress.repairMatches,1)
  const later=after.progress.mistakes[0]
  assert.equal(later.state,'DELAY_VERIFY_D1')
  assert.ok(!later.due && !later.exercise && !later.variantRef && later.nextAt-after.progress.serverNow>86300000)
  await practice.locator('[data-repair-feedback]').waitFor()
  const result=await report(practice,false,'DELAY_VERIFY_D1')
  assert.equal(result.progress.mistakes[0].nextAt,later.nextAt)
  await report(h5,true,'DELAY_VERIFY_D1')
  await practice.context().close()
  assert.match(key,/^[a-f0-9-]{36}$/)
  assert.equal(command.action,'REPAIR')
  assert.equal(command.variantRef,due.variantRef)
  assert.equal(command.paper,'CET4')
  assert.equal(command.question,3)
  await fixture.start(account)
  const receipt=await fixture.call('POST',route,command,[200],key)
  assert.equal(receipt.revision,result.revision)
  await fixture.call('POST',route,{...command,option:(command.option+1)%3},[409],key)
  await fixture.call('POST',route,{...command,expectedRevision:result.revision},[409])
  await fixture.call('POST',route,{...command,expectedRevision:result.revision,matched:true},[422])
  const replay=await fixture.call('GET',route+'?include=progress')
  assert.equal(replay.progress.repairs,1)
  await fixture.finish()
  return command
}

if(process.argv[2]==='--report-only') {
  assert.ok(process.argv[3],'Use an existing successful synthetic skills account')
  try {
    credentials()
    const cert=new X509Certificate(localCertificate())
    const pin=createHash('sha256').update(cert.publicKey.export({format:'der',type:'spki'})).digest('base64')
    browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
      args:['--ignore-certificate-errors-spki-list='+pin]})
    const h5=await open(true,true)
    await report(h5,true,'DELAY_VERIFY_D1')
    assert.equal(counters.posts+counters.errors+counters.blocked,0)
    console.log(JSON.stringify({result:'PASS',scope:'READ_ONLY_H5_REPORT',output,...counters}))
  } catch(error) {
    console.error(JSON.stringify({result:'FAIL',stage,output,...counters,failures,error:error.name,
      line:error.stack?.split('\n').find(line=>line.includes('local-skills-browser.mjs:'))}))
    process.exitCode=1
  } finally { if (browser) await browser.close() }
  process.exit(process.exitCode??0)
}

try {
  await fixture.start(account)
  await fixture.qualify()
  const {principalId} = await fixture.call('GET','/iam/principal/me')
  assert.ok(/^[a-f0-9-]{36}$/.test(principalId))
  const original = await fixture.call('GET',route)
  assert.equal(original.revision,0)
  assert.deepEqual(original.history,[])
  assert.ok(!Object.hasOwn(original,'phonetics'))
  if (scope === 'ALL_SKILLS') {
    const extra = await fixture.call('GET',route + '?include=phonetics')
    assert.equal(extra.phonetics.scope,'LOCAL_SYNTHETIC_ONLY')
    assert.equal(extra.phonetics.setCode,'LOCAL_EN_48_V1')
    assert.equal(extra.phonetics.pairs.length,17)
    assert.doesNotMatch(JSON.stringify(extra),/"(reference|papers|writing|dictation)"/)
  }
  await fixture.call('POST',route,{action:'START',paper:'CET4',expectedRevision:0,score:4},[422])
  await fixture.call('POST',route,{action:'START',paper:'checkpoint',expectedRevision:0},[409])
  await fixture.finish()
  stage = 'prepare-learner'
  const firstDay = run(process.execPath,['scripts/dev/local-first-day.mjs',account,'15'],{timeout:120000})
  assert.equal(JSON.parse(firstDay).result,'PASS')
  const cert = new X509Certificate(localCertificate())
  const pin = createHash('sha256').update(cert.publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser = await chromium.launch({channel:process.env.PHRASESTAR_BROWSER ?? 'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list=' + pin,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
  const web = await open(false)
  stage = 'dictation'
  const [picker] = await Promise.all([web.waitForEvent('filechooser'),web.locator('[data-skills-pack]').click()])
  await picker.setFiles(asset)
  await web.locator('[data-skills-play]').click()
  await web.locator('[data-local-practice] progress').waitFor()
  await web.waitForFunction(() => document.querySelector('[data-local-practice] progress')?.value > 0)
  await web.locator('[data-local-practice] textarea').first().fill('Could we move our meeting to Friday?')
  const dictation = await act(web,'[data-skills-dictation]')
  assert.equal(dictation.history[0].matched,true)
  assert.equal(dictation.history[0].activity,'DICTATION')
  stage = 'synthetic-recording'
  await web.locator('[data-skills-mode=speak]').click()
  await web.locator('[data-skills-shadow]').click()
  await web.locator('[data-skills-live=true]').waitFor()
  await web.waitForFunction(() => document.querySelector('[data-local-practice] progress')?.value > 0.35)
  await web.locator('[data-skills-stop]').click()
  await web.locator('[data-skills-replay]').click()
  await web.locator('[data-skills-erase]').click()
  await web.locator('[data-skills-replay]').waitFor({state:'hidden'})
  counters.syntheticRecording = true
  if (scope === 'ALL_SKILLS') {
    stage = 'phonetics'
    await web.locator('[data-skills-mode=sounds]').click()
    await web.locator('[data-skills-sound="47"]').waitFor()
    counters.phonemes = await web.locator('[data-skills-sound]').count()
    assert.equal(counters.phonemes,48)
    await web.locator('[data-skills-example]').click()
    await web.locator('[data-local-voice=spoken],[data-local-voice=voiceUnavailable]').waitFor()
    counters.voice = await web.locator('[data-local-voice]').getAttribute('data-local-voice')
    await web.locator('[data-skills-pair-choice]').first().click()
    await web.locator('[data-skills-pair-result]').waitFor()
    await screenshot(web,'web-phonetics','[data-skills-pair]')
  }
  stage = 'writing'
  await web.locator('[data-skills-mode=write]').click()
  await web.locator('[data-local-practice] textarea').first().fill('Can we reschedule the meeting?')
  await web.locator('[data-skills-compare]').click()
  await web.locator('[data-skills-reflect]').click()
  const writing = await act(web,'[data-skills-writing]')
  assert.equal(writing.history[0].matched,true)
  assert.equal(writing.history[0].reflection,'done')
  await screenshot(web,'web-writing','[data-skills-history]')
  stage = 'exam'
  await web.locator('[data-skills-mode=exam]').click()
  const started = await act(web,'[data-skills-start=CET4]')
  assert.equal(started.active.status,'RUNNING')
  await act(web,'[data-skills-question="0"] [data-skills-option="1"]')
  const paused = await act(web,'[data-skills-pause]')
  assert.equal(paused.active.status,'PAUSED')
  assert.equal(paused.active.selections[0],1)
  await web.context().close()

  const h5 = await open(true)
  stage = 'cross-device'
  await h5.locator('[data-skills-resume]').waitFor()
  const resumed = await act(h5,'[data-skills-resume]')
  assert.equal(resumed.active.attemptId,started.active.attemptId)
  assert.equal(resumed.active.selections[0],1)
  await screenshot(h5,'h5-restored','[data-skills-question="0"]')
  // Original fixtures: three correct answers and one deliberate mistake.
  for (const [question,option] of [[1,0],[2,2],[3,0]]) {
    await act(h5,'[data-skills-question="' + question + '"] [data-skills-option="' + option + '"]')
  }
  stage = 'submit'
  const final = await act(h5,'[data-skills-submit]')
  assert.equal(final.active,undefined)
  assert.equal(final.history[0].correct,3)
  assert.deepEqual(final.history[0].weak,['grammar'])
  assert.equal(final.unlocked,true)
  await h5.locator('[data-skills-result]').waitFor()
  await screenshot(h5,'h5-result','[data-skills-result]')
  await h5.reload()
  await connect(h5)
  assert.equal(await h5.locator('[data-skill-result]').count(),3)
  await h5.locator('[data-skills-details]').first().click()
  await h5.locator('[data-skills-detail]').waitFor()
  assert.ok((await h5.locator('[data-skills-detail]').innerText()).includes('At the library'))
  stage = 'checkpoint'
  await h5.locator('[data-skills-mode=checkpoint]').click()
  await act(h5,'[data-skills-start=checkpoint]')
  for (const [i,answer] of [0,2,1,1].entries()) {
    await act(h5,'[data-skills-question="' + i + '"] [data-skills-option="' + answer + '"]')
  }
  const milestone = await act(h5,'[data-skills-submit]')
  assert.equal(milestone.history[0].correct,4)
  assert.deepEqual(milestone.history[0].weak,[])
  stage = 'cet6'
  await h5.locator('[data-skills-mode=exam]').click()
  await act(h5,'[data-skills-start=CET6]')
  for (const [i,answer] of [1,0,2,1].entries()) {
    await act(h5,'[data-skills-question="' + i + '"] [data-skills-option="' + answer + '"]')
  }
  const advanced = await act(h5,'[data-skills-submit]')
  assert.equal(advanced.history[0].correct,4)
  assert.deepEqual(advanced.history.map(row => row.activity),['CET6','checkpoint','CET4','WRITING','DICTATION'])
  if (scope === 'ALL_SKILLS') {
    stage = 'mobile-phonetics'
    await h5.locator('[data-skills-mode=sounds]').click()
    await h5.locator('[data-skills-sound="47"]').waitFor()
    assert.equal(await h5.locator('[data-skills-sound]').count(),48)
    await h5.locator('[data-skills-pair-choice]').last().click()
    await h5.locator('[data-skills-pair-result]').waitFor()
    await screenshot(h5,'h5-phonetics','[data-skills-pair]')
  }
  const repairCommand=scope==='ALL_SKILLS' ? await verifyRepairs(h5,final.history[0]) : null
  await h5.context().close()

  stage = 'isolation-and-readback'
  await other.start(account + '-other')
  await other.qualify()
  const outsider = await other.call('GET',route)
  assert.deepEqual(outsider.history,[])
  if(repairCommand) {
    const outside=await other.call('GET',route+'?include=progress')
    assert.equal(outside.progress.exams,0)
    assert.deepEqual(outside.progress.mistakes,[])
    await other.call('POST',route,{...repairCommand,expectedRevision:0},[409])
  }
  await other.call('POST',route,{action:'SUBMIT',attemptId:started.active.attemptId,expectedRevision:0},[409],randomUUID())
  await other.finish()
  const sql = input => run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 assessment_service'],{input})
  const facts = sql("SELECT COUNT(*) FROM assessment_local_skill_attempt WHERE tenant_id='platform' AND principal_id='" +
    principalId + "' AND result_json NOT LIKE '%reschedule the meeting%' AND result_json NOT LIKE '%move our meeting%';")
  assert.equal(+facts,repairCommand?6:5)
  if(repairCommand) {
    const repairCount=sql("SELECT COUNT(*) FROM assessment_local_skill_attempt WHERE tenant_id='platform' AND principal_id='"+
      principalId+"' AND activity='REPAIR' AND result_json NOT LIKE '%reference%' AND result_json NOT LIKE '%options%';")
    assert.equal(+repairCount,1)
  }
  assert.match(started.active.attemptId,/^skill_[a-f0-9]{32}$/)
  assert.equal(sql("SELECT COUNT(*) FROM assessment_outbox_event WHERE event_name='learning.practice.completed.v1'" +
    " AND status='RECORDED' AND aggregate_id='" + started.active.attemptId + "';"),'1')
  assert.equal(counters.blocked,0)
  assert.equal(counters.errors,0)
  console.log(JSON.stringify({result:'PASS',scope,fixture:account,activities:5,examScores:[3,4,4],checkpointUnlocked:true,
    crossDevice:true,repairs:repairCommand?1:0,reportSkills:repairCommand?9:0,standaloneOutbox:'RECORDED',output,...counters}))
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',stage,fixture:account,output,...counters,failures,error:error.name,
    line:error.stack?.split('\n').find(line => line.includes('local-skills-browser.mjs:'))}))
  process.exitCode = 1
} finally {
  if (browser) await browser.close()
  const sessions = await Promise.allSettled([fixture.finish(),other.finish()])
  if (sessions.some(result => result.status === 'rejected')) process.exitCode = 1
}
