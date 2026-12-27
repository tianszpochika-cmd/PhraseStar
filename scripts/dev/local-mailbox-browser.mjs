// ADR-0038. Dedicated synthetic inbox, no account argument, no persistence of the mail body.
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID,X509Certificate} from 'node:crypto'
import {readFileSync,mkdirSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import {chromium} from 'playwright'
import {localBrowserContext,loginUrl} from './local-browser-policy.mjs'
import {learnerOrigin,gatewayOrigin,localCertificate} from './local-iam.mjs'
import {localClient} from './local-learner.mjs'
import {containers,checkDocker,readJson,docker,run} from './windows/local.mjs'
import {mail} from './windows/mail.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
checkDocker()
assert(mail('status').healthy)
const mysql=containers(['mysql']).mysql
assert(mysql?.healthy)
const registry=readJson('config/local-ports.json')
assert.equal(registry.host,'127.0.0.1')
const inbox='http://127.0.0.1:'+registry.services['mailpit-ui'].port+'/api/v1/'
const h5='http://127.0.0.1:'+registry.services['mobile-h5-dev'].port
const alias='verify-'+randomBytes(5).toString('hex')
const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({type:'spki',format:'der'})).digest('base64')
const route='/iam/local-email-confirmation'
const endpoint=gatewayOrigin+'/api/v1'+route
const client=localClient(),other=localClient()
const faults=[]
const failedRequests=[]
const output='.runtime/local-browser/mailbox'
mkdirSync(output,{recursive:true})
let stage='start',browser
async function read(path) {
  const result=await fetch(inbox+path,{redirect:'error',signal:AbortSignal.timeout(5000)})
  assert(result.ok)
  return result.json()
}
async function getCode(identifier) {
  const cutoff=Date.now()+15000
  do {
    const {messages}=await read('search?query='+encodeURIComponent('to:'+identifier))
    const samples=messages.filter(m=>m.Subject==='[PhraseStar local] Confirm email'&&m.To.length===1&&m.To[0].Address===identifier)
    assert(samples.length<=1,'unexpected duplicate')
    if(samples.length) {
      const message=await read('message/'+encodeURIComponent(samples[0].ID))
      assert(message.To.length===1&&message.To[0].Address===identifier)
      const value=message.Text.split(/\r?\n/).find(v=>/^\d{8}$/.test(v))
      assert(value)
      return value
    }
    await wait(200)
  } while(Date.now()<cutoff)
  throw Error('synthetic mail missing')
}
const response=method=>r=>r.url()===endpoint && r.request().method()===method
async function open(mobile,auth) {
  const origin=mobile?h5:learnerOrigin
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1366,height:900},
    reducedMotion:'reduce',hasTouch:mobile},()=>faults.push('blocked'))
  await context.route(endpoint,request=>{
    const r=request.request()
    if(r.method()!=='POST')return request.fallback()
    const body=r.postDataJSON()
    if(!r.headers()['idempotency-key'] || !(body.action==='SEND'&&Object.keys(body).length===1
      ||body.action==='CONFIRM' && /^\d{8}$/.test(body.code) && Object.keys(body).length===2)) return request.abort()
    return request.continue()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(35000)
  page.on('console',m=>{if(m.type()==='error')faults.push(mobile?'h5-console':'web-console')})
  page.on('response',r=>{
    const path=new URL(r.url()).pathname
    if(r.status()>=400 && failedRequests.length<24) failedRequests.push({
      mobile,status:r.status(),area:path.split('/').slice(0,5).map(x=>/^[a-z-]{1,23}$/.test(x)?x:'').join('/')})
  })
  page.on('pageerror',()=>faults.push('page'))
  stage=(mobile?'h5':'web')+' login'
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'))
  assert.equal(new URL(page.url()).origin,origin)
  await page.locator('input[name=identifier]:visible').first().fill(auth.identifier)
  await page.locator('input[name=password]:visible').first().fill(auth.password)
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert.equal(login.status(),200)
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage=(mobile?'h5':'web')+' settings'
  const [start]=await Promise.all([page.waitForResponse(response('GET')),
    page.goto(origin+(mobile?'/#/pages/settings/settings?localMailbox=1':'/settings/privacy?localMailbox=1'))])
  assert.equal(start.status(),200)
  const panel=page.locator('[data-local-mailbox]:visible').first()
  await panel.waitFor()
  assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  return {page,panel}
}
async function submit({page,panel},which,expected) {
  const [sent]=await Promise.all([page.waitForResponse(response('POST')),panel.locator('[data-mail-'+which+']').click()])
  assert.equal(sent.status(),200)
  const data=(await sent.json()).data
  assert.deepEqual(data,{status:expected})
  await panel.locator('[data-mail-state='+expected+']').waitFor()
  return sent.request().headers()['idempotency-key']
}
try {
  const setup=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'5'],{timeout:150000}))
  assert.equal(setup.result,'PASS')
  await client.start(alias)
  await client.qualify()
  await other.start('verify-'+randomBytes(5).toString('hex'))
  await other.qualify()
  const me=await client.call('GET','/iam/principal/me')
  const auth=JSON.parse(readFileSync('.runtime/local-accounts/'+alias+'.json','utf8'))
  assert(auth.identifier.startsWith('lab-'+alias+'-') && auth.identifier.endsWith('@local.invalid'))
  assert.deepEqual(await client.call('GET',route),{status:'NOT_STARTED'})
  await client.call('POST',route,{action:'SEND',owner:'invalid'},[400])
  await wait(65000)
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
  const web=await open(false,auth)
  stage='send'
  const key=await submit(web,'send','SENT')
  assert.deepEqual(await client.call('POST',route,{action:'SEND'},[200],key),{status:'SENT'})
  assert.deepEqual(await client.call('POST',route,{action:'SEND'}),{status:'RATE_LIMITED'})
  const value=await getCode(auth.identifier)
  await web.panel.screenshot({path:output+'/web.png'})
  // Full account settings also loads the device, consent and privacy views.
  // Separate those reads across the existing IAM rate windows.
  await wait(65000)
  const mobile=await open(true,auth)
  stage='owner and request isolation'
  assert.deepEqual(await other.call('POST',route,{action:'CONFIRM',code:value}),{status:'NOT_STARTED'})
  await client.call('POST',route,{action:'CONFIRM',code:value},[409],key)
  const input=mobile.panel.locator('input:visible').first()
  const incorrect=value==='00000000'?'11111111':'00000000'
  stage='incorrect'
  await input.fill(incorrect)
  const rejected=await submit(mobile,'verify','REJECTED')
  assert.deepEqual(await client.call('POST',route,{action:'CONFIRM',code:incorrect},[200],rejected),{status:'SENT'})
  stage='confirm'
  await input.fill(value)
  const verified=await submit(mobile,'verify','VERIFIED')
  assert.deepEqual(await client.call('POST',route,{action:'CONFIRM',code:value},[200],verified),{status:'VERIFIED'})
  assert.deepEqual(await client.call('POST',route,{action:'CONFIRM',code:value}),{status:'ALREADY_USED'})
  assert.deepEqual(await other.call('GET',route),{status:'NOT_STARTED'})
  await mobile.panel.screenshot({path:output+'/mobile.png'})
  await web.panel.locator('[data-mail-refresh]').click()
  await web.panel.locator('[data-mail-state=VERIFIED]').waitFor()
  stage='database'
  const hash=createHash('sha256').update(me.principalId).digest('hex')
  const sql="SELECT failures,verified_at IS NOT NULL,code_binding IS NULL FROM iam_local_mailbox_confirmation WHERE SHA2(principal_id,256)='"+hash+"'"
  const result=docker('exec',mysql.id,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB iam_service -e "$1"','--',sql)
  assert.equal(result,'1\t1\t1')
  assert.deepEqual((await client.call('GET','/iam/principal/me')).permissions,me.permissions)
  assert.deepEqual(faults,[])
  console.log(JSON.stringify({result:'PASS',alias,web:true,h5:true,issued:1,rejected:1,verified:1,codeRemoved:true}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',stage,faults,failedRequests,name:error.name,last:client.calls.at(-1)?.status,alias,
    line:error.stack?.split('\n').find(line=>line.includes('local-mailbox-browser.mjs:'))}))
  process.exitCode=1
} finally {
  await browser?.close()
  await Promise.allSettled([client.finish(),other.finish()])
}
