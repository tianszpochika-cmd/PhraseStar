// L12-04. Use only the explicitly prepared 5/15 minute pair. All share
// references are transient. No link leaves the loopback browser or is logged.
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { credentials, digest, readRun, runDirectory } from './local-curriculum-fixtures.mjs';
import { localBrowserContext, loginUrl } from './local-browser-policy.mjs';
import { gatewayOrigin, learnerOrigin, localCertificate } from './local-iam.mjs';
import { localClient } from './local-learner.mjs';
import { checkDocker, containers, docker, readJson, root } from './windows/local.mjs';

const check = ok => { if (!ok) throw new Error('share verification failed'); };
const id = process.argv[2];
const directory = runDirectory(id);
const [other,owner] = readRun(id);
const progress = readJson(join(directory,'verified-days.json'));
const day = progress.at(-1);
const expected = day.profiles[1];
check(owner.dailyQuotaMinutes===15 && other.dailyQuotaMinutes===5
  && readFileSync(join(directory,'minutes.txt'),'utf8').trim()==='P1_DAILY_PLAN_V1'
  && Number(readFileSync(join(directory,'day.txt'),'utf8'))===day.day-1 && [14,30,90].includes(day.day)
  && /^\d{4}-\d\d-\d\d$/.test(day.date) && expected.total>0);
const api = gatewayOrigin + '/api/v1';
const issue = '/learning/reports/DAILY/shares?date=' + day.date;
const revoke = ref => '/learning/report-shares/' + ref + '/revoke';
const read = ref => api + '/public/learning/report-shares/' + ref;
const ports = readJson(join(root,'config/local-ports.json'));
const mobileOrigin = 'http://127.0.0.1:' + ports.services['mobile-h5-dev'].port;
const output = mkdtempSync(join(tmpdir(),'report-share-local-'));
const subject = localClient(), visitor = localClient();
const refs = new Set();
const pending = new Set();
let browser, mysql, phase='prepare', receipt, preview;
const failures=[];
const count={anonymous:0,visible:0,revoked:0,restored:0};
const payload = async response => {
  check(response.ok());
  const envelope=await response.json();
  return envelope?.data ?? envelope;
};
function remember(issued) {
  check(/^[0-9a-f]{32}$/.test(issued.ref));
  refs.add(issued.ref);
  pending.add(issued.ref);
  check(issued.status==='ACTIVE' && issued.publicPath==='/api/v1/public/learning/report-shares/'+issued.ref
    && Math.abs(Date.parse(issued.expiresAt) - Date.now() - 7*86400000)<60000);
}
async function contextFor(origin,mobile=false) {
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1320,height:900},
    reducedMotion:'reduce',hasTouch:mobile},()=>failures.push('blocked'));
  const page=await context.newPage();
  page.setDefaultTimeout(40000);
  page.on('pageerror',()=>failures.push('page error'));
  page.on('console',log=>{ if (log.type()==='error') failures.push('console error'); });
  return page;
}
async function issueFromWeb() {
  phase='owner login';
  const page=await contextFor(learnerOrigin);
  await page.route('**/*',route=>{
    const req=route.request();
    if (req.method()==='POST' && req.headers()['idempotency-key'] && /^\s*\{\s*\}\s*$/.test(req.postData() ?? '')
        && ((preview && !receipt && req.url()===api+issue && req.headers()['if-match']==='"'+preview+'"')
          || (receipt && req.url()===api+revoke(receipt.ref)))) return route.continue();
    return route.fallback();
  });
  const auth=credentials(owner.name);
  await page.goto(learnerOrigin+'/login');
  await page.locator('input[name=identifier]:visible').first().fill(auth.identifier);
  await page.locator('input[name=password]:visible').first().fill(auth.password);
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click()]);
  check(login.ok());
  await page.waitForFunction(()=>!location.href.includes('/login'));
  await page.waitForLoadState('networkidle');
  phase='report preview';
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().split('?')[0]===api+'/learning/stats/daily-report'
    && r.request().method()==='GET' && r.ok()),page.goto(learnerOrigin+'/b2/report')]);
  const report=await payload(response);
  check(report.period?.periodStart===day.date && report.period.newItems===expected.fresh
    && report.period.reviewItems===expected.reviews && /^[a-f0-9]{64}$/.test(report.period.previewDigest));
  preview=report.period.previewDigest;
  await page.locator('[data-share-issue]:visible').first().click();
  await page.locator('dialog[open] [data-sharing-scope]:visible').first().waitFor();
  phase='web issue';
  const [issued]=await Promise.all([page.waitForResponse(r=>r.url()===api+issue && r.request().method()==='POST'),
    page.locator('[data-share-confirm]:visible').first().click()]);
  receipt=await payload(issued);
  remember(receipt);
  await page.locator('[data-share-revoke]:visible').first().waitFor();
  return async () => {
    phase='web revoke';
    await page.locator('[data-share-revoke]:visible').first().click();
    const [revoked]=await Promise.all([page.waitForResponse(r=>r.url()===api+revoke(receipt.ref)&&r.request().method()==='POST'),
      page.locator('[data-share-confirm]:visible').first().click()]);
    check((await payload(revoked)).status==='REVOKED');
    pending.delete(receipt.ref);
  };
}
async function anonymous(mobile) {
  const origin=mobile ? mobileOrigin : learnerOrigin;
  const page=await contextFor(origin,mobile);
  const app=mobile?'h5':'web';
  const url=ref=>origin+(mobile?'/#/pages/report-share/report-share?ref=':'/share/reports/')+ref;
  await page.route('**/*',route=>{
    const req=route.request();
    if (req.url().startsWith(api+'/') || req.url()===loginUrl) {
      if (!['GET','OPTIONS'].includes(req.method()) || ![...refs].some(ref=>req.url()===read(ref))
          || req.headers().authorization || req.headers().cookie) {
        failures.push('anonymous request scope');
        return route.abort();
      }
    }
    return route.fallback();
  });
  return async (ref,status,restore=false)=>{
    phase=app+' '+status+(restore?' restore':'');
    const [response]=await Promise.all([page.waitForResponse(r=>r.url()===read(ref)&&r.request().method()==='GET'),
      restore ? page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))
        : page.goto(url(ref),{waitUntil:'domcontentloaded'})]);
    const headers=await response.request().allHeaders();
    check(!headers.authorization && !headers.cookie);
    const report=await payload(response);
    check(report.status===status);
    count.anonymous++;
    if (restore) count.restored++;
    const container=page.locator('[data-share-status="'+status+'"]:visible').first();
    await container.waitFor();
    check(page.url()===url(ref) && Boolean(await page.title())
      && !await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count()
      && await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if (status==='ACTIVE') {
      const allowed=new Set(['status','availability','copy','periodStart','periodEndExclusive','newItems',
        'reviewItems','durationStatus','durationCopy','activeMillis','suggestion','suggestionBasis']);
      check(Object.keys(report).every(field=>allowed.has(field)) && report.periodStart===day.date
        && report.newItems===expected.fresh && report.reviewItems===expected.reviews);
      const summary=container.locator('[data-public-summary]:visible').first();
      await summary.waitFor();
      const counts=await summary.locator('[data-share-counts]:visible').first().innerText();
      check(counts.includes(String(expected.fresh)) && counts.includes(String(expected.reviews)));
      count.visible++;
    } else {
      check(Object.keys(report).length===1 && !await page.locator('[data-public-summary]').count());
      count.revoked++;
    }
    await page.screenshot({path:join(output,app+'-'+status+(restore?'-restored':'')+'.png'),animations:'disabled'});
  };
}
function database() {
  check(refs.size===2 && /^[0-9a-f]{64}$/.test(owner.owner));
  const inScope=[...refs].map(ref=>"'"+ref+"'").join(',');
  const sql="SELECT COUNT(*),COUNT(revoked_at),SUM(snapshot_json->>'$.periodStart'='"+day.date+"'),"
    +"SUM(snapshot_json->>'$.newItems'="+expected.fresh+"), SUM(snapshot_json->>'$.reviewItems'="+expected.reviews+") "
    +"FROM b25_learning_report_share WHERE tenant_id='platform' AND SHA2(principal_id,256)='"+owner.owner
    +"' AND report_type='DAILY' AND share_ref IN ("+inScope+")";
  const counts=docker('exec',mysql,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names learning_service -e "$1"','--',sql);
  check(counts.trim()==='2\t2\t2\t2\t2');
}
try {
  checkDocker();
  const db=containers(['mysql']).mysql;
  check(db.healthy && Number.isInteger(expected.fresh) && Number.isInteger(expected.reviews));
  mysql=db.id;
  await subject.start(owner.name);
  await visitor.start(other.name);
  check(digest((await subject.call('GET','/iam/principal/me')).principalId)===owner.owner);
  check(digest((await visitor.call('GET','/iam/principal/me')).principalId)===other.owner);
  const cert=new X509Certificate(localCertificate());
  const pin=createHash('sha256').update(cert.publicKey.export({type:'spki',format:'der'})).digest('base64');
  browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin]});
  const withdraw=await issueFromWeb();
  phase='other subject denied';
  await visitor.call('POST',revoke(receipt.ref),{},[404]);
  phase='companion revoked link';
  const prior=await subject.call('POST',issue,{},[200],randomUUID(),preview);
  remember(prior);
  check(prior.ref!==receipt.ref);
  await subject.call('POST',revoke(prior.ref),{});
  pending.delete(prior.ref);
  const web=await anonymous(false), h5=await anonymous(true);
  for (const device of [web,h5]) {
    await device(receipt.ref,'ACTIVE');
    await device(prior.ref,'REVOKED');
    await device(receipt.ref,'ACTIVE');
  }
  await withdraw();
  for (const device of [web,h5]) await device(receipt.ref,'REVOKED',true);
  phase='readback';
  database();
  check(!failures.length);
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',phase,failures,count,name:error.name,
    line:error.stack?.match(/local-report-share-browser[.]mjs:\d+:\d+/)?.[0]}));
  process.exitCode=1;
} finally {
  for(const ref of [...pending]) {
    try { await subject.call('POST',revoke(ref),{}); pending.delete(ref); }
    catch { process.exitCode=1; }
  }
  if (browser) await browser.close();
  await Promise.allSettled([subject.finish(),visitor.finish()]);
  const evidence={result:process.exitCode===1?'FAIL':'PASS',day:day.day,count,issued:refs.size,
    outstanding:pending.size,phase,failures,anonymousRestore:'pageshow lifecycle event',screenshots:output};
  writeFileSync(join(directory,'shares-'+Date.now()+'.json'),JSON.stringify(evidence,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(evidence));
}

