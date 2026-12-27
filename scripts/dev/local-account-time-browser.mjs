// BC-065 Web and H5, synthetic login, real study receipts and a server report read.
import assert from 'node:assert/strict';
import { randomBytes, createHash, X509Certificate } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { gatewayOrigin, learnerOrigin, localCertificate } from './local-iam.mjs';
import { loginUrl, localBrowserContext } from './local-browser-policy.mjs';
import { localClient } from './local-learner.mjs';
import { run } from './windows/local.mjs';

const pin = createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({format:'der',type:'spki'})).digest('base64');
const ports = JSON.parse(readFileSync('config/local-ports.json','utf8'));
const browser = await chromium.launch({channel:process.env.PHRASESTAR_BROWSER ?? 'msedge',headless:true,
  args:['--ignore-certificate-errors-spki-list='+pin]});
const folder = '.runtime/local-browser/account-time';
mkdirSync(folder,{recursive:true});
let stage = 'fixture';
const result = [];
const offlineTest=process.argv.includes('--offline');
const longQueue=process.argv.includes('--long-queue');
const errors = [];
const matches = (path,method='GET') => r => r.url() === gatewayOrigin+'/api/v1'+path && r.request().method()===method;
const signal = matches('/learning/stats/study-time','POST');
async function check(app) {
  const mobile = app === 'h5';
  const origin = mobile ? 'http://127.0.0.1:' + ports.services['mobile-h5-dev'].port : learnerOrigin;
  const alias = 'timeui-'+randomBytes(4).toString('hex');
  const provision = run(process.execPath,['scripts/dev/local-first-day.mjs',alias,longQueue?'45':'5'],{timeout:120000});
  assert.equal(JSON.parse(provision).result,'PASS');
  const auth = JSON.parse(readFileSync('.runtime/local-accounts/'+alias+'.json','utf8'));
  assert.ok(auth.identifier.startsWith('lab-'+alias+'-') && auth.identifier.endsWith('@local.invalid'));
  const context = await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1366,height:920},
    reducedMotion:'reduce',hasTouch:mobile},()=>errors.push('blocked'));
  await context.route('**/*',route=>{
    const req = route.request(), url=new URL(req.url());
    const recovery=offlineTest && url.pathname==='/api/v1/learning/stats/study-time' && url.search==='?recover=true';
    if (req.method()==='POST' && url.origin===gatewayOrigin && (!url.search || recovery) && !url.username && !url.password
        && /^\/api\/v1\/(?:learning\/stats\/study-time|learning\/practice\/today\/ltask_due_[0-9]+\/open|assessment\/sessions\/asess_[A-Za-z0-9_.:-]+\/attempts|learning\/tasks\/ltask_due_[0-9]+\/complete)$/.test(url.pathname)
        && !/password|identifier/i.test(req.postData()??'')) return route.continue();
    return route.fallback();
  });
  let page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('console',msg=>{if(msg.type()==='error')errors.push('console')});
  page.on('pageerror',()=>errors.push('pageerror'));
  const sent = [];
  page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/stats/study-time')) sent.push(r.postDataJSON().kind)});
  stage=app+' login';
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'));
  assert.equal(new URL(page.url()).origin,origin);
  await page.locator('input[name=identifier]:visible').first().fill(auth.identifier);
  await page.locator('input[name=password]:visible').first().fill(auth.password);
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()]);
  assert.ok(login.ok());
  await page.waitForFunction(()=>!location.href.includes('/login'));
  await page.waitForLoadState('networkidle');
  stage=app+' today';
  const [today]=await Promise.all([page.waitForResponse(matches('/learning/today')),
    page.goto(origin+(mobile?'/#/pages/today/today':'/today'))]);
  const due=(await today.json()).data.items.filter(i=>i.arrangement==='DUE');
  if(longQueue) {
    assert.ok(due.length>=10);
    await page.locator('[data-daily-estimate]:visible').first().waitFor();
    await page.screenshot({path:folder+'/'+app+'-queue.png',animations:'disabled',fullPage:true});
  }
  const item = longQueue ? due.at(-1) : due[0];
  await page.locator(mobile?'[data-due-item-id="'+item.itemId+'"]:visible':
    '[data-due-item="'+item.itemId+'"] [data-start-verified-today]:visible').first().click();
  let timer = page.locator('[data-account-time]:visible').first();
  await timer.waitFor();
  if(longQueue){
    await page.screenshot({path:folder+'/'+app+'-queue-open.png',animations:'disabled'});
    if(!mobile)assert.ok(await page.locator('#today-practice').evaluate(el=>{
      const header=document.querySelector('.v2-topbar');
      const top=el.getBoundingClientRect().top;
      return el.contains(document.activeElement) && header && top>=header.getBoundingClientRect().bottom-1 && top<innerHeight*0.65;
    }),'practice panel overlaps navigation');
  }
  await page.bringToFront();
  assert.equal(await timer.getAttribute('data-account-time'),'idle');
  assert.equal(sent.length,0);
  async function toggle(name) {
    stage=app+' '+name;
    const [reply] = await Promise.all([page.waitForResponse(signal),timer.click()]);
    assert.equal(reply.status(),200);
    return (await reply.json()).data.creditedSeconds;
  }
  assert.equal(await toggle('start'),0);
  if(offlineTest) {
    stage=app+' offline';
    await context.setOffline(true);
    await page.locator('[data-account-time=offline]:visible').first().waitFor();
    await page.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith('yx:dev:practice-boundary:')));
    await page.close();
    await context.setOffline(false);
    stage=app+' reopen';
    page=await context.newPage();
    page.on('console',msg=>{if(msg.type()==='error')errors.push('console')});
    page.on('pageerror',()=>errors.push('pageerror'));
    page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/stats/study-time')) sent.push(r.postDataJSON().kind)});
    const [remaining]=await Promise.all([page.waitForResponse(matches('/learning/today')),
      page.goto(origin+(mobile?'/#/pages/today/today':'/today'))]);
    const resumed=(await remaining.json()).data.items.find(i=>i.itemId===item.itemId);
    assert.equal(resumed.practiceTaskId,item.practiceTaskId);
    await page.locator(mobile?'[data-due-item-id="'+item.itemId+'"]:visible':
      '[data-due-item="'+item.itemId+'"] [data-start-verified-today]:visible').first().click();
    timer=page.locator('[data-account-time]:visible').first();
    await timer.waitFor();
    await page.bringToFront();
    stage=app+' replay';
    const [replayed,fresh]=await Promise.all([
      page.waitForResponse(matches('/learning/stats/study-time?recover=true','POST')),
      page.waitForResponse(signal),timer.click()]);
    assert.equal(replayed.status(),200);
    assert.equal(replayed.request().postDataJSON().kind,'OFFLINE');
    assert.equal((await replayed.json()).data.creditedSeconds,0);
    assert.equal((await fresh.json()).data.creditedSeconds,0);
    assert.notEqual(fresh.request().postDataJSON().stream,replayed.request().postDataJSON().stream);
    await page.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('yx:dev:practice-boundary:')));
  }
  await wait(2300);
  const elapsed = await toggle('pause');
  assert.ok(elapsed>=2);
  assert.equal(await timer.getAttribute('data-account-time'),'paused');
  await page.screenshot({path:folder+'/'+app+'-paused.png'});
  await wait(1100);
  assert.equal(await toggle('resume'),0);
  await wait(1200);
  await page.locator('[data-answer-option]:visible').first().click();
  stage=app+' settle';
  const [saved] = await Promise.all([
    page.waitForResponse(matches('/learning/tasks/'+item.practiceTaskId+'/complete','POST')),
    page.locator('[data-submit-practice]:visible').first().click()
  ]);
  assert.ok(saved.ok());
  assert.equal(sent.at(-1),'STOP');
  await page.locator('[data-practice-explanation]:visible').first().waitFor();
  assert.ok(!/mobile\.verifiedPractice/.test(await page.locator('body').innerText()));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:folder+'/'+app+'-saved.png'});
  await context.close();
  stage=app+' report';
  const client=localClient();
  try {
    await client.start(alias);
    const month=await client.call('GET','/learning/stats/study-time');
    const report=await client.call('GET','/learning/stats/daily-report');
    assert.equal(report.period.activeMillis,month.creditedSeconds*1000);
    assert.ok(month.creditedSeconds>=elapsed && month.creditedSeconds>0);
    result.push({app,signals:sent,creditedSeconds:month.creditedSeconds});
  } finally { await client.finish() }
}

try {
  await check('web');
  await check('h5');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({result:'PASS',checks:result}));
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',stage,errors,name:error.name,
    line:error.stack?.split('\n').find(l=>l.includes('local-account-time-browser.mjs:'))}));
  process.exitCode=1;
} finally { await browser.close() }
