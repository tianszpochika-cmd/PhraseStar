// Dedicated synthetic owners only. Run local-first-day.mjs once per fixture before this acceptance.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { gatewayOrigin, learnerOrigin } from './local-iam.mjs'
import { root, safeDirectory } from './windows/local.mjs'
import { localClient } from './local-learner.mjs'
import { localBrowserContext, loginUrl } from './local-browser-policy.mjs'
import { launch } from './local-skill-repair-browser.mjs'

const mode = process.argv[2]
assert(process.argv.length===3 && ['--begin-web','--resume-h5','--web','--h5','--concurrency','--peer','--reports-web','--reports-h5','--readback'].includes(mode))
const alias = mode==='--peer' ? 'grammar-peer' : 'grammar-qa'
const folder=join(root,'.runtime','grammar-qa')
safeDirectory(join(root,'.runtime'))
mkdirSync(folder,{recursive:true})
safeDirectory(folder)
const id=randomUUID(), file=join(folder,id+'.json')
const endpoint='/assessment/local-grammar'
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
const api=gatewayOrigin+'/api/v1'+endpoint
const evidence={mode,steps:[],statuses:[],errors:0,warnings:0,blocked:0,requests:0,commands:0,passed:false}
let step='fixture'
function actor() {
  const base=join(root,'.runtime','local-accounts',alias)
  for(const suffix of ['.json','.registered']){
    const st=lstatSync(base+suffix)
    assert(st.isFile()&&st.nlink===1&&st.size<4096)
  }
  const value=JSON.parse(readFileSync(base+'.json','utf8'))
  assert(value.identifier===readFileSync(base+'.registered','utf8') &&
    new RegExp('^lab-'+alias+'-[a-f0-9]{10}@local[.]invalid$').test(value.identifier))
  return value
}
function clean(data) {
  assert.equal(data.version,'local-grammar-v1')
  assert.equal(data.topics.length,36)
  assert.equal(new Set(data.topics.map(t=>t.cefrLevel+'/'+t.kind)).size,36)
  if (data.current) {
    assert(!/accepted|answerRules|correctOption|tokenOrder/i.test(JSON.stringify(data.current.exercise)))
    if(data.phase==='QUESTION') {
      assert(!data.current.feedback)
      assert(!data.topics.find(t=>t.topicCode===data.current.topicCode).latest)
    }
  }
}
async function verifyApi() {
  const c=localClient({correlate:true})
  actor()
  try {
    await c.start(alias)
    const get=async()=>{const data=await c.call('GET',endpoint);clean(data);return data}
    const before=await get()
    evidence.before=before.revision
    if(mode==='--peer') {
      assert.equal(before.revision,0)
      assert(!before.current && before.topics.every(t=>!t.answered && !t.dueAt && !t.latest))
      evidence.steps.push('no-foreign-results')
    } else if(mode==='--concurrency') {
      assert.equal(before.phase,'IDLE')
      const target=before.topics.find(t=>t.topicCode==='a1-fill')
      assert(!target.dueAt)
      const pin={topicCode:target.topicCode,contentVersionId:target.contentVersionId}
      const key=randomUUID()
      const open={...pin,action:'OPEN',expectedRevision:before.revision}
      const post=(body,key=randomUUID(),statuses=[200])=>c.call('POST',endpoint,body,statuses,key)
      const [first,replay]=await Promise.all([post(open,key),post(open,key)])
      assert.deepEqual(replay,first)
      assert.equal(first.revision,before.revision+1)
      await post({...open,contentVersionId:target.contentVersionId+1},key,[409])
      await post(open,randomUUID(),[409])
      const active=await get()
      assert.equal(active.current.topicCode,target.topicCode)
      const submit={...pin,action:'ANSWER',expectedRevision:active.revision,answer:{text:'children'}}
      await post({...submit,correct:true},randomUUID(),[400])
      const answerKey=randomUUID()
      const [one,two]=await Promise.all([post(submit,answerKey),post(submit,answerKey)])
      assert.deepEqual(one,two)
      await post({...submit,answer:{text:'wrong'}},answerKey,[409])
      assert((await get()).current.feedback.correct)
      await post({...pin,action:'NEXT',expectedRevision:one.revision})
      assert.deepEqual(await post(submit,answerKey),one)
      const after=await get()
      assert.equal(after.phase,'IDLE')
      assert.equal(after.revision,before.revision+3)
      assert.equal(after.topics.find(t=>t.topicCode===target.topicCode).answered,target.answered+1)
      evidence.steps.push('parallel-same-key','different-digest','stale-version','stale-revision','reject-client-score','late-replay')
    } else {
      evidence.revision=before.revision
      evidence.phase=before.phase
      evidence.attempts=before.topics.reduce((n,t)=>n+t.answered,0)
      evidence.correct=before.topics.reduce((n,t)=>n+t.correct,0)
      evidence.pending=before.topics.filter(t=>!!t.dueAt).length
      evidence.stepSummary=Object.fromEntries(before.topics.filter(t=>t.answered).map(t=>[t.topicCode,[t.answered,t.correct,t.reviewStage]]))
    }
    evidence.requests=c.calls.filter(r=>r.route===endpoint).length
    evidence.statuses=c.calls.filter(r=>r.route===endpoint).map(r=>r.status)
  } finally { await c.finish() }
}

// Fixed user actions for these authored prompts. The browser never reads an answer bank or a hidden score.
const web=[
  ['b1-choice','a'],['b2-fill','will have completed'],['c1-repair','not touch'],
  ['c2-rewrite','Had it not been for the tide, the boat would have grounded.'],
  ['a1-order',['Please','send','me','a postcard.']],['a2-contrast','b']
]
const h5=[
  ['c2-choice','c'],['c1-fill','had'],['b2-repair','entering'],
  ['a2-rewrite','It takes me ten minutes to walk to work.'],
  ['b1-order',['We','find','it','difficult','to tell','the two sounds apart.']],['a1-contrast','a']
]
async function testUi(browser) {
  const mobile=mode.endsWith('h5')
  const origin=mobile?'http://127.0.0.1:18183':learnerOrigin
  const context=await localBrowserContext(browser,origin,{viewport:mobile?{width:390,height:844}:{width:1320,height:860},
    hasTouch:mobile,reducedMotion:'reduce'},()=>evidence.blocked++)
  let offline=false
  const submitted=[]
  const responseChecks=[]
  await context.route('**/*',route=>{
    const r=route.request()
    if(r.url()===api&&r.method()==='POST'&&r.headers()['idempotency-key']&&!mode.startsWith('--reports')) {
      evidence.commands++
      if(r.postDataJSON().action==='ANSWER')submitted.push(r.headers()['idempotency-key'])
      return route.continue()
    }
    return route.fallback()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(22000)
  page.on('pageerror',()=>evidence.errors++)
  page.on('console',m=>{
    if(m.type()==='error' && !(offline&&m.text().includes('ERR_INTERNET_DISCONNECTED')))evidence.errors++
    if(m.type()==='warning')evidence.warnings++
  })
  page.on('response',r=>{
    if(r.status()>=400)evidence.statuses.push(r.status())
    if(r.url()===api&&r.request().method()==='GET') {
      evidence.requests++
      const check=r.json().then(data=>clean(data.data)).then(()=>true,()=>false)
      responseChecks.push(check)
    }
  })
  step='signin'
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'),{waitUntil:'domcontentloaded'})
  const input=page.locator('input[name=identifier]:visible').first()
  await input.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password}=actor()
  await input.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert(signed.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  const visit=path=>page.goto(origin+path,{waitUntil:'domcontentloaded'})
  async function inspect(panel,tag) {
    const box=await panel.evaluate(el=>({width:Math.round(el.getBoundingClientRect().width),
      right:Math.round(el.getBoundingClientRect().right),viewport:innerWidth,overflow:el.scrollWidth-el.clientWidth}))
    assert(box.width>=235&&box.right<=box.viewport+2&&box.overflow<=2)
    evidence.views??=[]
    evidence.views.push({tag,...box})
  }
  if(mode.startsWith('--reports')) {
    for(const key of ['report','mistakes']){
      step=key
      await visit(mobile?'/#/pages/b10-report/b10-report?view='+(key==='report'?'daily':'mistakes'):key==='report'?'/reports/weakness':'/mistakes')
      if(mobile)await page.locator('.report-tab:visible').nth(key==='report'?1:0).click()
      const tab=page.locator('[data-grammar-lab="'+key+'"]:visible').first()
      await tab.locator('[data-grammar-link="a1-choice"]').waitFor()
      assert(await tab.locator('[data-grammar-stage]').count()>=1)
      await inspect(tab,key)
      evidence.steps.push(key)
    }
    await page.locator('[data-grammar-lab="mistakes"]:visible [data-grammar-link="a1-choice"]').first().click()
    await page.locator('[data-grammar-start="a1-choice"]:visible').first().waitFor()
    evidence.steps.push('to-practice')
  } else {
    step='load'
    await visit(mobile?'/#/pages/b3-grammar/b3-grammar':'/grammar')
    const lab=page.locator('[data-grammar-lab="practice"]:visible').first()
    await lab.waitFor()
    const find=selector=>lab.locator(selector)
    const click=selector=>find(selector).first().click()
    const shot=async name=>lab.screenshot({path:join(folder,id.slice(0,8)+'-'+name+'.png'),animations:'disabled'})
    async function start(topic) {
      step='open-'+topic
      await click('[data-grammar-grade="'+topic.slice(0,2).toUpperCase()+'"]')
      await click('[data-grammar-start="'+topic+'"]')
      await find('[data-grammar-prompt]').waitFor()
      assert.equal(await find('[data-grammar-feedback]').count(),0)
    }
    async function answer(topic,value,correct=true,disconnected=false) {
      step='select-'+topic
      if(Array.isArray(value)) {
        const options=find('[data-grammar-option]')
        const labels=(await options.allInnerTexts()).map(x=>x.trim())
        for(const part of value) {
          assert(labels.includes(part))
          await options.nth(labels.indexOf(part)).click()
        }
        assert.equal((await find('[data-grammar-sentence]').innerText()).trim(),value.join(' '))
      } else if(value.length===1)await click('[data-grammar-option="'+value+'"]')
      else await lab.locator('textarea:visible').first().fill(value)
      step='submit-'+topic
      if(disconnected) {
        offline=true
        await context.setOffline(true)
        try {
          await click('[data-grammar-submit]')
          await find('[data-grammar-retry]').waitFor()
        } finally {await context.setOffline(false);offline=false}
        await click('[data-grammar-retry]')
        assert.equal(submitted.length,2)
        assert.equal(submitted[0],submitted[1])
        evidence.steps.push('offline-same-key')
      } else await click('[data-grammar-submit]')
      const feedback=find('[data-grammar-feedback]')
      await feedback.waitFor()
      assert.equal(await feedback.getAttribute('data-correct'),correct?'yes':'no')
      assert((await feedback.innerText()).length>20)
      await inspect(lab,topic)
      if(topic.endsWith('order')||!correct)await shot(topic)
      await click('[data-grammar-next]')
      await find('[data-grammar-grade="A1"]').waitFor()
      evidence.steps.push(topic)
    }
    if(mode==='--begin-web') {
      await start('a1-choice')
      await answer('a1-choice','a',false,true)
      await start('a1-choice')
      assert((await find('[data-grammar-prompt]').innerText()).includes('maps'))
      evidence.steps.push('pending-variant')
    } else if(mode==='--resume-h5') {
      step='resume-variant'
      await find('[data-grammar-prompt]').waitFor()
      assert((await find('[data-grammar-prompt]').innerText()).includes('maps'))
      await answer('a1-choice','c')
      // uni-app renders a custom uni-button. Playwright only recognizes
      // disabled on native controls. Verify the next-day lock by touch too.
      const deferred=find('[data-grammar-start="a1-choice"]')
      assert(await deferred.evaluate(el=>el.hasAttribute('disabled') && el.getAttribute('disabled')!=='false'))
      await deferred.scrollIntoViewIfNeeded()
      const rect=await deferred.boundingBox()
      assert(rect)
      const prior=evidence.commands
      await page.touchscreen.tap(rect.x+rect.width/2,rect.y+rect.height/2)
      const last=find('[data-grammar-start="a1-contrast"]')
      await last.scrollIntoViewIfNeeded()
      await last.click({trial:true})
      assert.equal(await find('[data-grammar-prompt]').count(),0)
      assert.equal(evidence.commands,prior)
      evidence.steps.push('mobile-last-topic-reachable')
      evidence.steps.push('deferred')
    } else {
      for(const [topic,value] of mobile?h5:web){await start(topic);await answer(topic,value)}
    }
  }
  assert((await Promise.all(responseChecks)).every(Boolean))
  assert.equal(evidence.statuses.length+evidence.blocked+evidence.errors,0)
  await context.close()
}

let browser
try {
  if(['--concurrency','--peer','--readback'].includes(mode))await verifyApi()
  else {
    browser=await launch()
    await testUi(browser)
  }
  evidence.passed=true
} catch(e) {
  evidence.failure={step,type:e.name,line:e.stack?.match(/local-grammar-browser[.]mjs:(\d+)/)?.[1]}
  process.exitCode=1
} finally {
  await browser?.close()
  writeFileSync(file,JSON.stringify(evidence,null,2),{flag:'wx'})
  console.log(JSON.stringify({file,...evidence}))
}
