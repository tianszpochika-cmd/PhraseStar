// R1-060…069: use one of the explicit synthetic clock accounts, never a real user.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { credentials,readRun,runDirectory } from './local-curriculum-fixtures.mjs';
import { localBrowserContext,loginUrl } from './local-browser-policy.mjs';
import { gatewayOrigin,learnerOrigin,localCertificate } from './local-iam.mjs';
import { localClient } from './local-learner.mjs';

const run=process.argv[2];
const [account,other]=readRun(run);
const progress=JSON.parse(readFileSync(join(runDirectory(run),'verified-days.json'),'utf8'));
assert.ok(progress.length>=2);
const day=progress.at(-2);
const expected=day.profiles[0];
const ports=JSON.parse(readFileSync('config/local-ports.json','utf8'));
const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({type:'spki',format:'der'})).digest('base64');
const browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
  args:['--ignore-certificate-errors-spki-list='+pin]});
const url='/learning/stats/daily-archives';
const endpoint=gatewayOrigin+'/api/v1'+url;
const visitor=localClient();
const folder='.runtime/local-browser/report-archives';
mkdirSync(folder,{recursive:true});
const failures=[];
let phase='login';
let initial;
async function verify(mobile) {
  const origin=mobile?'http://127.0.0.1:'+ports.services['mobile-h5-dev'].port:learnerOrigin;
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1366,height:920},
    reducedMotion:'reduce',hasTouch:mobile},()=>failures.push('blocked'));
  await context.route(endpoint,route=>{
    const request=route.request();
    if (request.method()!=='POST') return route.fallback();
    const command=request.postDataJSON();
    if (!mobile && command.reason==='SEAL' && command.expectedVersion===0 && command.date===day.date)
      return route.continue();
    return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror',()=>failures.push('page'));
  const auth=credentials(account.name);
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'));
  assert.equal(new URL(page.url()).origin,origin);
  await page.locator('input[name=identifier]:visible').first().fill(auth.identifier);
  await page.locator('input[name=password]:visible').first().fill(auth.password);
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()]);
  assert.ok(login.ok());
  await page.waitForFunction(()=>!location.href.includes('/login'));
  await page.waitForLoadState('networkidle');
  phase=mobile?'mobile archive':'web archive';
  await page.goto(origin+(mobile?'/#/pages/b10-report/b10-report?view=daily':'/b2/report'));
  const [monthly]=await Promise.all([
    page.waitForResponse(r=>r.url()===gatewayOrigin+'/api/v1/learning/stats/study-time?include=learning'),
    page.locator('[data-archive-open]:visible').first().click()
  ]);
  assert.equal(monthly.status(),200);
  const {learning}= (await monthly.json()).data;
  assert.equal(learning.availability,'READY');
  const rows=progress.map(d=>d.profiles[0]).filter(d=>d.date>=learning.periodStart && d.date<learning.periodEndExclusive);
  assert.ok(rows.length);
  assert.equal(learning.newItems,rows.reduce((n,d)=>n+d.fresh,0));
  assert.equal(learning.reviewItems,rows.reduce((n,d)=>n+d.reviews,0));
  assert.match(await page.locator('[data-month-summary]').first().innerText(),new RegExp(String(learning.newItems)));
  const [found]=await Promise.all([
    page.waitForResponse(r=>r.url()===endpoint+'?date='+day.date && r.request().method()==='GET'),
    page.locator('[data-archive-read]:visible').first().click()
  ]);
  let response=found;
  if (!mobile && found.status()===404) {
    [response]=await Promise.all([
      page.waitForResponse(r=>r.url()===endpoint && r.request().method()==='POST'),
      page.locator('[data-archive-write]:visible').first().click()
    ]);
  }
  assert.equal(response.status(),200);
  const report=(await response.json()).data;
  assert.equal(report.date,day.date);
  assert.equal(report.newItems,expected.fresh);
  assert.equal(report.reviewItems,expected.reviews);
  assert.ok(report.sealed && report.reportVersion===1);
  if (initial) assert.deepEqual(report,initial);
  else initial=report;
  const panel=page.locator('[data-local-archive]:visible').first();
  await panel.locator('[data-archive-report]').waitFor();
  assert.ok((await panel.innerText()).includes(day.date));
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  const action=panel.locator('[data-archive-write]:visible').first();
  await action.click({trial:true});
  assert.ok(await action.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
    const dock=document.querySelector('.report-action-bar');
    return !!hit && el.contains(hit) && (!dock || rect.bottom<=dock.getBoundingClientRect().top);
  }));
  await panel.screenshot({path:folder+'/'+(mobile?'h5':'web')+'.png'});
  await context.close();
}
try {
  await verify(false);
  await verify(true);
  phase='isolation';
  await visitor.start(other.name);
  await visitor.call('GET',url+'?date='+day.date,undefined,[404]);
  assert.deepEqual(failures,[]);
  console.log(JSON.stringify({result:'PASS',date:day.date,version:initial.reportVersion,items:expected.total,
    web:true,h5:true,otherDenied:true}));
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',phase,name:error.name,failures,
    line:error.stack?.split('\n').find(l=>l.includes('local-archive-browser.mjs:'))}));
  process.exitCode=1;
} finally { await visitor.finish(); await browser.close() }
