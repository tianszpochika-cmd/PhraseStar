// R1-004 / L51. Normal browser login, concurrent reload and sign-out.
// Two newly provisioned adults only; inspect the public session projection,
// not browser storage, request credentials or cookies.
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {createHash,randomBytes,X509Certificate} from 'node:crypto'
import {lstatSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {localClient} from './local-learner.mjs'
import {gatewayOrigin,learnerOrigin,iamOrigin,localCertificate} from './local-iam.mjs'
import {localBrowserContext,loginUrl} from './local-browser-policy.mjs'
import {readJson,root,run,safeDirectory} from './windows/local.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
assert.equal(learnerOrigin,'http://127.0.0.1:18180')
const mobileOrigin='http://127.0.0.1:'+readJson(join(root,'config/local-ports.json')).services['mobile-h5-dev'].port
const me=gatewayOrigin+'/api/v1/iam/principal/me'
const refresh=iamOrigin+'/api/v1/auth/token/refresh'
let stage='setup',browser
const stats={profiles:0,logins:0,switched:0,logout:0,identityChecks:0,rotations:[],fail:[],console:0,blocked:0}
const hash=value=>createHash('sha256').update(value).digest('hex')
async function actor(){
  const alias='life-'+randomBytes(5).toString('hex')
  const setup=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'15'],{timeout:150000}))
  assert(setup.result==='PASS' && setup.tasks>0)
  const dir=join(root,'.runtime','local-accounts')
  safeDirectory(dir)
  const path=join(dir,alias+'.json')
  const stat=lstatSync(path)
  assert(stat.isFile()&&stat.nlink===1&&stat.size<=1024)
  const account=readJson(path)
  assert(account.identifier.startsWith('lab-'+alias+'-')&&account.identifier.endsWith('@local.invalid'))
  const api=localClient()
  try{
    await api.start(alias)
    const data=await api.call('GET','/iam/principal/me')
    return {account,owner:hash(data.principalId)}
  } finally {await api.finish()}
}
async function surface(isH5){
  const app=isH5?'h5':'web'
  const origin=isH5?mobileOrigin:learnerOrigin
  const login=origin+(isH5?'/#/pages/login/login':'/login')
  const context=await localBrowserContext(browser,origin,{viewport:isH5?{width:390,height:844}:{width:1280,height:900}},()=>stats.blocked++)
  stats.profiles++
  async function tab(){
    const p=await context.newPage()
    p.setDefaultTimeout(25000)
    p.on('pageerror',()=>stats.console++)
    p.on('console',m=>{if(m.type()==='error')stats.console++})
    p.on('response',r=>{
      const url=r.url()
      if(r.request().method()==='OPTIONS')return
      if(url===refresh)stats.rotations.push({app,status:r.status()})
      if(r.status()>=400){
        const headers=r.headers(),requestId=headers['x-request-id'],traceId=headers['x-trace-id']
        stats.fail.push({app,status:r.status(),step:stage,endpoint:url===me?'me':url===refresh?'refresh':url===loginUrl?'login':'owner',
          requestId:/^(?:req[-_][a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(requestId)?requestId:null,
          traceId:/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(traceId)?traceId:null})
      }
    })
    return p
  }
  const view=await tab()
  async function identity(p,expected,action){
    const [reply]=await Promise.all([p.waitForResponse(r=>r.url()===me&&r.request().method()==='GET'),action()])
    assert(reply.ok())
    const {data}=await reply.json()
    if(hash(data.principalId)!==expected.owner)throw new Error('stale identity')
    stats.identityChecks++
    await p.waitForLoadState('networkidle')
    assert(!p.url().includes('/login')&&!p.url().includes('/forbidden'))
    assert(!!(await p.title())&&(await p.locator('body').innerText()).trim().length>15)
    assert.equal(await p.locator('vite-error-overlay').count(),0)
  }
  async function signIn(expected){
    stage=app+' login'
    await view.goto(login)
    const field=view.locator('input[name=identifier]:visible').first()
    await field.waitFor()
    assert.equal(new URL(view.url()).origin,origin)
    await field.fill(expected.account.identifier)
    await view.locator('input[name=password]:visible').first().fill(expected.account.password)
    await identity(view,expected,async()=>{
      const [auth]=await Promise.all([view.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
        view.locator(isH5?'.login-submit':'button[type=submit]').first().click()])
      assert.equal(auth.status(),200)
      await view.waitForFunction(()=>!location.href.includes('/login'))
      stats.logins++
    })
  }
  async function concurrent(expected) {
    stage=app+' concurrent-reload'
    const second=await tab()
    const location=view.url()
    const start=stats.rotations.length
    await Promise.all([identity(view,expected,()=>view.reload()),identity(second,expected,()=>second.goto(location))])
    assert(stats.rotations.length>=start+2)
    await second.close()
    stage=app+' repeat-reload'
    await identity(view,expected,()=>view.reload())
    await identity(view,expected,()=>view.reload())
  }
  async function signOut(){
    stage=app+' logout'
    if(isH5){
      await view.goto(origin+'/#/pages/profile/profile')
      await view.locator('.profile-logout').click()
    } else await view.goto(origin+'/forbidden')
    const [reply]=await Promise.all([
      view.waitForResponse(r=>r.url().endsWith('/auth/logout')&&r.request().method()==='POST'),
      view.locator(isH5?'.profile-danger':'.v2-forbidden-actions button').first().click()
    ])
    assert(reply.ok())
    await view.locator('input[name=identifier]:visible').first().waitFor()
    stats.logout++
  }
  return {signIn,concurrent,signOut}
}
try{
  const a=await actor(), b=await actor()
  assert(a.owner!==b.owner)
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
  const web=await surface(false),h5=await surface(true)
  for(const ui of [web,h5])await ui.signIn(a)
  // Each reload also restores the real dashboard. Preserve simultaneous
  // reloads inside each pair but separate device runs by the full rate window.
  await wait(62000)
  await web.concurrent(a)
  await wait(62000)
  await h5.concurrent(a)
  for(const ui of [web,h5]){
    await wait(62000)
    await ui.signOut()
    await ui.signIn(b)
    await ui.concurrent(b)
    stats.switched++
    await ui.signOut()
  }
  assert.equal(stats.identityChecks,20)
  assert(stats.rotations.length>=16 && stats.rotations.every(row=>row.status===200))
  assert.equal(stats.fail.length+stats.console+stats.blocked,0)
  console.log(JSON.stringify({result:'PASS',...stats}))
}catch(error){
  console.error(JSON.stringify({result:'FAIL',stage,...stats,kind:error.name,
    line:error.stack?.match(/local-auth-browser[.]mjs:(\d+)/)?.[1]}))
  process.exitCode=1
}finally{await browser?.close()}
