// Exercise recovery of a newly created synthetic identity, never another account.
// The out-of-band code is entered by the test and is never logged or written to a file.
import assert from 'node:assert/strict';
import { randomBytes,randomUUID,createHash,X509Certificate } from 'node:crypto';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { iamRequest,iamOrigin,learnerOrigin,localCertificate } from './local-iam.mjs';
import { localBrowserContext,loginUrl } from './local-browser-policy.mjs';
import { secureLocalDirectory } from './windows/local.mjs';
import { mail } from './windows/mail.mjs';

assert.equal(process.argv.length,2,'This check takes no account input');
assert.ok(mail('status').healthy);
const ports = JSON.parse(readFileSync('config/local-ports.json','utf8'));
const inbox='http://127.0.0.1:'+ports.services['mailpit-ui'].port;
const alias='mail-'+randomBytes(6).toString('hex');
const identifier='lab-'+alias+'-'+randomBytes(5).toString('hex')+'@local.invalid';
const password=()=> 'Local!'+randomBytes(24).toString('base64url')+'9q';
const newPassword=password();
const device={deviceName:'Local recovery check',deviceType:'WEB',clientVersion:'local-test'};
const post=body=>({method:'POST',headers:{'Idempotency-Key':randomUUID(),Origin:learnerOrigin,'x-client-platform':'web'},body});
const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({type:'spki',format:'der'})).digest('base64');
const browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
  args:['--ignore-certificate-errors-spki-list='+pin]});
let phase='register';
let errors=0;
async function received() {
  const read=async path=>{
    const response=await fetch(inbox+'/api/v1/'+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
    assert.ok(response.ok);
    return response.json();
  };
  const end=Date.now()+10000;
  do {
    const {messages}=await read('search?query='+encodeURIComponent('to:'+identifier));
    const exact=messages.filter(m=>m.Subject==='[PhraseStar local] Password reset' &&
      m.To?.length===1 && m.To[0].Address===identifier);
    if(exact.length===1) {
      const message=await read('message/'+encodeURIComponent(exact[0].ID));
      assert.ok(message.To?.length===1 && message.To[0].Address===identifier);
      const code=message.Text.split(/\r?\n/).find(s=>/^[A-Za-z0-9_-]{64}$/.test(s));
      assert.ok(code);
      return code;
    }
    await wait(300);
  }while(Date.now()<end);
  throw new Error('missing synthetic mail');
}

try {
  const registered=await iamRequest('/api/v1/auth/register',post({identifier,password:password(),device}));
  assert.equal(registered.status,201);
  const context=await localBrowserContext(browser,learnerOrigin,{viewport:{width:1280,height:880}},()=>errors++);
  const base=iamOrigin+'/api/v1/auth/password-reset/';
  for(const path of ['request','confirm']) await context.route(base+path,route=>{
    const r=route.request();
    if(r.method()==='OPTIONS')return route.continue();
    if(r.method()!=='POST'||r.postDataJSON()?.identifier!==identifier)return route.abort();
    return route.continue();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror',()=>errors++);
  page.on('console',m=>{if(m.type()==='error')errors++});
  phase='request';
  await page.goto(learnerOrigin+'/reset-password');
  assert.equal(new URL(page.url()).origin,learnerOrigin);
  await page.locator('#reset-identifier').fill(identifier);
  const submit=page.locator('button[type=submit]').first();
  const [request]=await Promise.all([page.waitForResponse(r=>r.url()===base+'request'&&r.request().method()==='POST'),submit.click()]);
  assert.equal(request.status(),202);
  const view=await request.json();
  assert.deepEqual(view.data,{accepted:true});
  phase='mail';
  const resetToken=await received();
  phase='confirm';
  await page.locator('#reset-step-switch').click();
  await page.locator('#reset-identifier').fill(identifier);
  await page.locator('#reset-token').fill(resetToken);
  await page.locator('#reset-password').fill(newPassword);
  const [saved]=await Promise.all([page.waitForResponse(r=>r.url()===base+'confirm'&&r.request().method()==='POST'),submit.click()]);
  assert.equal(saved.status(),204);
  phase='replay';
  const again=await iamRequest('/api/v1/auth/password-reset/confirm',post({identifier,resetToken,newPassword:password()}));
  assert.equal(again.status,401);
  phase='sign in';
  await page.goto(learnerOrigin+'/login');
  await page.locator('input[name=identifier]:visible').first().fill(identifier);
  await page.locator('input[name=password]:visible').first().fill(newPassword);
  const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),submit.click()]);
  assert.equal(signed.status(),200);
  await page.waitForFunction(()=>!location.href.includes('/login'));
  const dir='.runtime/local-accounts';
  mkdirSync(dir,{recursive:true});
  secureLocalDirectory(dir);
  writeFileSync(dir+'/'+alias+'.json',JSON.stringify({identifier,password:newPassword}),{flag:'wx',mode:0o600});
  writeFileSync(dir+'/'+alias+'.registered',identifier,{flag:'wx',mode:0o600});
  assert.equal(errors,0);
  console.log(JSON.stringify({result:'PASS',reset:204,alreadyUsed:again.status,login:200,errors}));
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',phase,errors,type:error.name,
    line:error.stack?.split('\n').find(l=>l.includes('local-reset-browser.mjs:'))}));
  process.exitCode=1;
} finally {await browser.close()}
