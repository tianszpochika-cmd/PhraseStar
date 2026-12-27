import {strict as assert} from 'node:assert'
import {createHash,X509Certificate} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {gatewayOrigin,learnerOrigin,localCertificate} from './local-iam.mjs'
import {loginUrl,localBrowserContext} from './local-browser-policy.mjs'
import {readJson,root,local,safeDirectory} from './windows/local.mjs'

const [id]=process.argv.slice(2)
assert(process.argv.length===3 && /^[a-f0-9]{16}$/.test(id))
const alias='bonus-'+id
const expected=readJson(join(local,'completion-'+id+'.json'))
assert.equal(expected.key,id)
const folder=join(root,'.runtime/local-accounts')
safeDirectory(folder)
const auth=readJson(join(folder,alias+'.json'))
assert(auth.identifier.startsWith('lab-'+alias+'-')&&auth.identifier.endsWith('@local.invalid'))
const ports=readJson(join(root,'config/local-ports.json'))
const mobileOrigin='http://127.0.0.1:'+ports.services['mobile-h5-dev'].port
const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({type:'spki',format:'der'})).digest('base64')
const browser=await chromium.launch({channel:'msedge',args:['--ignore-certificate-errors-spki-list='+pin]})
const output=join(root,'.runtime/local-browser/course-points')
mkdirSync(output,{recursive:true})
const faults=[]
let stage='setup'
try {
  for(const mobile of [false,true]) {
    const origin=mobile?mobileOrigin:learnerOrigin
    stage=mobile?'H5 login':'Web login'
    const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1360,height:920},
      reducedMotion:'reduce',hasTouch:mobile},()=>faults.push('blocked'))
    const page=await context.newPage()
    page.on('pageerror',()=>faults.push('page'))
    page.on('console',m=>{if(m.type()==='error')faults.push('console')})
    await page.goto(origin+(mobile?'/#/pages/login/login':'/login'))
    assert.equal(new URL(page.url()).origin,origin)
    await page.locator('input[name=identifier]:visible').first().fill(auth.identifier)
    await page.locator('input[name=password]:visible').first().fill(auth.password)
    const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
      page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
    assert.equal(login.status(),200)
    await page.waitForFunction(()=>!location.href.includes('/login'))
    await page.waitForLoadState('networkidle')
    stage=mobile?'H5 score':'Web score'
    const match=r=>r.url()===gatewayOrigin+'/api/v1/gamification/me/summary'&&r.request().method()==='GET'&&r.status()!==401
    const [reply]=await Promise.all([page.waitForResponse(match),page.goto(origin+(mobile?
      '/#/pages/not-open/not-open?feature=games&localGames=1':'/world?localGames=1'))])
    assert.equal(reply.status(),200)
    const envelope=await reply.json()
    const value=envelope.data??envelope
    assert.equal(createHash('sha256').update(value.subjectRef).digest('hex'),expected.owner)
    assert.equal(value.serverScore,15*expected.items)
    const panel=page.locator('[data-course-rewards]:visible').first()
    const score=panel.locator('[data-course-score="'+value.serverScore+'"]')
    await score.waitFor()
    const [refresh]=await Promise.all([page.waitForResponse(match),panel.locator('[data-course-refresh]').click()])
    assert.equal(refresh.status(),200)
    await score.waitFor()
    await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await panel.screenshot({path:join(output,mobile?'h5.png':'web.png'),animations:'disabled'})
    await context.close()
  }
  assert.deepEqual(faults,[])
  console.log(JSON.stringify({result:'PASS',web:true,h5:true,coursePoints:expected.items*15,refreshed:true}))
} catch(e) {
  console.error(JSON.stringify({result:'FAIL',stage,name:e.name,faults,line:e.stack?.split('\n').find(s=>s.includes('local-practice-rewards-browser.mjs:'))}))
  process.exitCode=1
} finally {await browser.close()}
