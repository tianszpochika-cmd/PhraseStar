// Two learner surfaces, scoped fixtures. No export of identity, raw requests, answer keys or cookies.
import assert from 'node:assert/strict'
import { readFileSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { root, safeDirectory } from './windows/local.mjs'
import { gatewayOrigin, learnerOrigin } from './local-iam.mjs'
import { localClient } from './local-learner.mjs'
import { localBrowserContext, loginUrl, onboardingDiagnostics } from './local-browser-policy.mjs'
import { launch } from './local-skill-repair-browser.mjs'

const [mode='--check',...choices]=process.argv.slice(2)
const all=['A1','A2','B1','B2','C1','C2']
const levels=choices.length?choices:all
assert(['--check','--web','--h5','--peer','--resume','--resume-web'].includes(mode) && levels.every(v=>all.includes(v)))
assert.equal(new Set(levels).size,levels.length)
const actor=mode==='--peer'?'reading-peer':'reading-qa'
assert.equal(learnerOrigin,'http://127.0.0.1:18180')
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
const folder=join(root,'.runtime','reading-qa')
safeDirectory(join(root,'.runtime'))
mkdirSync(folder,{recursive:true})
safeDirectory(folder)
const out=join(folder,randomUUID()+'.json')
const report={mode,finished:[],blocked:0,errors:0,writes:{},status:[],views:[],passed:false}
let step='fixture'
function auth() {
  const base=join(root,'.runtime','local-accounts',actor)
  for(const file of [base+'.json',base+'.registered']) {
    const st=lstatSync(file)
    assert(st.isFile() && st.nlink===1 && st.size<4096)
  }
  const c=JSON.parse(readFileSync(base+'.json','utf8'))
  assert(c.identifier===readFileSync(base+'.registered','utf8') &&
    new RegExp('^lab-'+actor+'-[0-9a-f]{10}@local[.]invalid$').test(c.identifier))
  return c
}
const writes=[
  ['PUT',/^\/learning\/reading\/local\/progress$/,'position'],
  ['POST',/^\/vocab\/library\/entries$/,'saved'],
  ['DELETE',/^\/vocab\/library\/entries\/[1-9][0-9]*$/,'removed'],
  ['POST',/^\/assessment\/sessions$/,'session'],
  ['POST',/^\/assessment\/sessions\/asess_[0-9a-f]{32}\/attempts$/,'attempt']
]
async function visit(browser,mobile) {
  const origin=mobile?'http://127.0.0.1:18183':learnerOrigin
  const context=await localBrowserContext(browser,origin,
    {viewport:mobile?{width:390,height:844}:{width:1366,height:912},hasTouch:mobile,reducedMotion:'reduce'},()=>report.blocked++)
  await context.route('**/*',route=>{
    const request=route.request()
    const url=new URL(request.url())
    if (url.origin===gatewayOrigin && actor==='reading-qa' && !mode.startsWith('--resume') && request.headers()['idempotency-key']) {
      const pair=writes.find(([method,matcher])=>request.method()===method && url.pathname.startsWith('/api/v1/')
        && matcher.test(url.pathname.slice(7)))
      if(pair) {
        const kind=pair[2]
        report.writes[kind]=(report.writes[kind]??0)+1
        return route.continue()
      }
    }
    return route.fallback()
  })
  const page=await context.newPage()
  const notices=onboardingDiagnostics(page)
  page.setDefaultTimeout(30000)
  page.on('pageerror',()=>report.errors++)
  page.on('response',r=>{
    if(r.status()<400)return
    if(r.request().method()==='GET'&&r.status()===404&&new URL(r.url()).pathname.endsWith('/dictionary'))notices.expected(r)
    else report.status.push([r.request().method(),r.status()])
  })
  step='login'
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'),{waitUntil:'domcontentloaded'})
  const input=page.locator('input[name=identifier]:visible').first()
  await input.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password}=auth()
  await input.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert(signed.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  step='reader'
  await page.goto(origin+(mobile?'/#/pages/b11-reading/b11-reading':'/reading'),{waitUntil:'domcontentloaded'})
  const panel=page.locator('[data-graded-reader]:visible').first()
  await panel.waitFor()
  const locate=sel=>panel.locator(sel)
  const click=async sel=>locate(sel).first().click()
  const ready=async()=>{
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-graded-reader]')).some(root=>
      root.getBoundingClientRect().width && root.getAttribute('aria-busy')!=='true' && root.querySelector('[data-reader-open],[data-reader-active],[role=alert]')))
    if(await locate('[role=alert]').count())throw Error('reader rejected action')
  }
  async function inspect(name) {
    const size=await panel.evaluate(el=>{
      const rect=el.getBoundingClientRect()
      return {width:Math.round(rect.width), right:Math.round(rect.right), viewport:window.innerWidth, overflow:el.scrollWidth-el.clientWidth}
    })
    assert(size.width>240&&size.right<=size.viewport+2&&size.overflow<=2)
    report.views.push({name,...size})
  }
  async function shot(name) {
    const file=join(folder,out.split(/[\\/]/).at(-1).slice(0,8)+'-'+name+'.png')
    await panel.screenshot({path:file,animations:'disabled',timeout:12000})
  }
  await ready()
  await inspect('catalog')
  if(mode==='--peer') {
    assert.equal(await locate('[data-reader-recent]').count(),0)
    report.finished.push('unrelated-owner')
  } else if(mode.startsWith('--resume')) {
    await click('[data-reader-recent]')
    await ready()
    assert(await locate('[data-reader-position]').getAttribute('data-reader-position')==='block-2')
    if(!mobile) {
      const margins=await locate('[data-reader-active]').evaluate(el=>({
        top:el.getBoundingClientRect().top,
        header:document.querySelector('header.topbar')?.getBoundingClientRect().bottom??0
      }))
      report.views.push(margins)
      assert(margins.top>=margins.header)
      await page.screenshot({path:join(folder,out.split(/[\\/]/).at(-1).slice(0,8)+'-resume.png')})
    }
    await inspect('resume')
    report.finished.push('restored')
  } else {
    for (const level of levels) {
      step='filter-'+level
      await click('[data-reader-level="'+level+'"]')
      await ready()
      for(let n=0; n<4&&await locate('[data-reader-more]').count(); n++){
        await click('[data-reader-more]')
        await ready()
      }
      const cards=locate('[data-reader-open]')
      const count=await cards.count()
      report.views.push({name:'catalog-'+level,count})
      assert.equal(count,[18,28,40,40,30,25][all.indexOf(level)])
      step='open-'+level
      const index=mobile && level!=='A1'?count-1:0
      await cards.nth(index).click()
      await ready()
      await inspect(level)
      if(level==='A1') {
        step='lookup-'+level
        await click('[data-reader-block="block-1"]')
        await ready()
        await click('[data-word="bus"]')
        await ready()
        await locate('[data-reader-gloss]').waitFor()
        const collected=()=>locate('[data-reader-bookmarked]').count()
        if(mobile)assert.equal(await collected(),1)
        if(Boolean(await collected())!==!mobile) {
          await click('[data-reader-bookmark]')
          await ready()
        }
        assert.equal(Boolean(await collected()),!mobile)
        await shot((mobile?'h5':'web')+'-word')
      }
      step='paragraphs-'+level
      let notes=0
      for(let n=1;n<=3;n++) {
        await click('[data-reader-block="block-'+n+'"]')
        await ready()
        assert(await locate('[data-reader-position]').getAttribute('data-reader-position')==='block-'+n)
        if(!await locate('[data-reader-cn]').count()) await click('[data-reader-translation]')
        assert((await locate('[data-reader-cn]').innerText()).trim().length>0)
        notes+=await locate('[data-reader-notes]').count()
      }
      assert.equal(notes,1)
      const questions=locate('[data-reader-question]')
      const questionCount=await questions.count()
      assert.equal(questionCount,all.indexOf(level)<3?1:2)
      for(let i=0;i<questionCount;i++) {
        const item=questions.nth(i)
        step='answer-'+level+'-'+i
        assert.equal(await item.locator('[data-reader-evidence]').count(),0)
        const options=item.locator('[data-reader-option]')
        await options.nth((all.indexOf(level)+Number(mobile)+i)%await options.count()).click()
        await item.locator('[data-reader-answer]').click()
        await ready()
        await item.locator('[data-reader-feedback]').waitFor()
        await item.locator('[data-reader-evidence]').click()
        await ready()
        assert(await locate('[data-reader-position]').getAttribute('data-reader-position')==='block-1')
      }
      if(level==='C2')await shot((mobile?'h5':'web')+'-feedback')
      await click('[data-reader-block="block-2"]')
      await ready()
      await click('[data-reader-list]')
      await ready()
      const recent=locate('[data-reader-recent]').first()
      assert((await recent.innerText()).includes(level))
      if(await locate('[data-reader-older]').count()) {
        await click('[data-reader-older]')
        await ready()
        assert((await locate('[data-reader-recent]').count())>5)
      }
      report.finished.push({level,count,notes,questionCount})
      console.log(JSON.stringify({mode,level,count,questionCount}))
      if(level!==levels.at(-1)) await wait(3000)
    }
  }
  Object.assign(report,notices.report())
  assert.equal(report.errors+report.blocked+report.consoleErrors,0)
  assert.equal(report.status.length,0)
  await context.close()
}

let browser
try {
  const client=localClient()
  try {
    await client.start(actor)
    await client.qualify()
    if(mode==='--check') {
      const list=await client.readPage('/reading/articles?pageSize=100')
      assert.equal(list.data.items.length,100)
      assert.equal(list.meta.hasMore,true)
      const tail=await client.readPage('/reading/articles?pageSize=100&cursor='+encodeURIComponent(list.meta.nextCursor))
      assert.equal(tail.data.items.length,81)
      assert.equal(tail.meta.hasMore,false)
      assert.equal(new Set([...list.data.items,...tail.data.items].map(a=>a.articleId)).size,181)
      const d=await client.call('GET','/reading/articles/660001/dictionary?tokenId=bus')
      assert(/^lv_[0-9a-f]{32}$/.test(d.vocabularyId))
      await client.call('GET','/learning/mistakes/queue')
      report.finished.push('181-articles-exact-word')
    }
  }finally{await client.finish()}
  if(mode!=='--check') {
    browser=await launch()
    await visit(browser,!['--web','--resume-web'].includes(mode))
  }
  report.passed=true
} catch(e) {
  report.failure={step,type:e.name,line:e.stack?.match(/local-reading-browser[.]mjs:(\d+)/)?.[1]}
  process.exitCode=1
} finally {
  await browser?.close()
  writeFileSync(out,JSON.stringify(report,null,2),{flag:'wx'})
  console.log(JSON.stringify({out,passed:report.passed,failure:report.failure,status:report.status,blocked:report.blocked,errors:report.errors}))
}
