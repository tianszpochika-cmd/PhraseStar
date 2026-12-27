// L35-01 real loopback HTTP, anonymous Web/H5, explicit two-owner fixture.
// --verify while the restricted clock is enabled. --after-restart on the
// next ordinary process (without that clock) checks expiry then revokes.
// Do not store a public link, cookies, tokens, page text or owner IDs.
import assert from 'node:assert/strict';
import { existsSync,lstatSync,mkdtempSync,renameSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { launch } from './local-skill-repair-browser.mjs';
import { localBrowserContext,loginUrl } from './local-browser-policy.mjs';
import { gatewayOrigin,learnerOrigin } from './local-iam.mjs';
import { checkDocker,containers,docker,readJson,root } from './windows/local.mjs';
import { readPair,credentials,signed } from './local-share-expiry-fixtures.mjs';
import { digest } from './local-curriculum-fixtures.mjs';

const [id,mode,...other]=process.argv.slice(2);
const after=mode==='--after-restart';
assert(!other.length && (mode==='--verify'||after));
const {users:[owner,visitor],dir,phase}=readPair(id);
const proof={mode,wallTTLSeconds:604800,steps:[],output:mkdtempSync(join(tmpdir(),'share-window-'))};
const api=gatewayOrigin+'/api/v1';
const h5='http://127.0.0.1:'+readJson(join(root,'config/local-ports.json')).services['mobile-h5-dev'].port;
const saved=join(dir,'confirmed.json');
const issue=date=>'/learning/reports/DAILY/shares?date='+date;
const revoke=receipt=>'/learning/report-shares/'+receipt.ref+'/revoke';
const publicUrl=receipt=>api+'/public/learning/report-shares/'+receipt.ref;
const allowed=['status','availability','copy','periodStart','periodEndExclusive','newItems','reviewItems',
  'durationStatus','durationCopy','activeMillis','suggestion','suggestionBasis'];
const receipts=[];
let stage='preflight',browser,db,errors=0,blocked=0;
function rows() {
  const query="SELECT COUNT(*),COUNT(DISTINCT share_ref),COALESCE(SUM(revoked_at IS NOT NULL),0),"
    +"COALESCE(SUM(LEFT(request_binding,16)='LOCAL_EXPIRY_V1|' AND CHAR_LENGTH(request_binding)<=160),0),"
    +"COALESCE(SUM(ABS(TIMESTAMPDIFF(SECOND,created_at,expires_at)-604800)<30),0) "
    +"FROM b25_learning_report_share WHERE tenant_id='platform' AND SHA2(principal_id,256)='"+owner.owner+"'";
  return docker('exec',db,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B learning_service -e "$1"',
    '--',query).split('\t').map(Number);
}
function advance(from,to) {
  assert(!after && readPair(id).phase===from);
  const file=join(dir,'phase.txt'),temp=file+'.'+process.pid;
  writeFileSync(temp,to+'\n',{flag:'wx',mode:0o600});
  renameSync(temp,file);
}
async function data(reply) {
  assert(reply.ok());
  const envelope=await reply.json();
  return envelope.data??envelope;
}
async function pageFor(origin,mobile=false) {
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1320,height:900},
    reducedMotion:'reduce',hasTouch:mobile},()=>blocked++);
  const page=await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror',()=>errors++);
  page.on('console',e=>{if(e.type()==='error'||e.type()==='warning') errors++;});
  return page;
}
async function confirm() {
  stage='owner web confirmation';
  const page=await pageFor(learnerOrigin);
  const auth=credentials(owner);
  await page.goto(learnerOrigin+'/login');
  assert.equal(new URL(page.url()).origin,learnerOrigin);
  await page.locator('input[name=identifier]:visible').first().fill(auth.identifier);
  await page.locator('input[name=password]:visible').first().fill(auth.password);
  const [login]=await Promise.all([
    page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click(),
  ]);
  assert(login.ok());
  await page.waitForFunction(()=>!location.href.includes('/login'));
  await page.waitForLoadState('networkidle');
  const [source]=await Promise.all([
    page.waitForResponse(r=>r.url().split('?')[0]===api+'/learning/stats/daily-report' && r.request().method()==='GET'),
    page.goto(learnerOrigin+'/b2/report'),
  ]);
  const {period}=await data(source);
  assert(period.availability==='READY' && period.newItems===1 && period.reviewItems===0);
  const date=period.periodStart, preview=period.previewDigest;
  assert(/^\d{4}-\d\d-\d\d$/.test(date) && /^[0-9a-f]{64}$/.test(preview));
  await page.route(api+issue(date),route=>{
    const request=route.request();
    const key=request.headers()['idempotency-key'];
    if(request.method()==='POST' && !existsSync(saved) && key && request.headers()['if-match']==='"'+preview+'"'
      && /^\s*\{\s*\}\s*$/.test(request.postData()??'')) {
      writeFileSync(saved,JSON.stringify({date,preview,key})+'\n',{flag:'wx',mode:0o600});
      return route.continue();
    }
    return route.fallback();
  });
  await page.locator('[data-share-issue]:visible').first().click();
  await page.locator('dialog[open] [data-sharing-scope]:visible').first().waitFor();
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url()===api+issue(date) && r.request().method()==='POST'),
    page.locator('[data-share-confirm]:visible').first().click(),
  ]);
  const issued=await data(response);
  assert.equal(issued.status,'ACTIVE');
  assert(Math.abs(Date.parse(issued.expiresAt)-Date.now()-604800000)<60000);
  await page.context().close();
  return issued;
}

async function anonymous(mobile) {
  const app=mobile?'h5':'web';
  const origin=mobile?h5:learnerOrigin;
  const page=await pageFor(origin,mobile);
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.url().startsWith(api+'/') || req.url()===loginUrl) {
      if(!['GET','OPTIONS'].includes(req.method()) || !receipts.some(r=>req.url()===publicUrl(r))
          || req.headers().authorization || req.headers().cookie) {
        blocked++;
        return route.abort();
      }
    }
    return route.fallback();
  });
  return async function observe(receipt,expected,step) {
    stage=step+' '+app;
    const url=origin+(mobile?'/#/pages/report-share/report-share?ref=':'/share/reports/')+receipt.ref;
    const persisted=page.url()===url;
    const [reply]=await Promise.all([
      page.waitForResponse(r=>r.url()===publicUrl(receipt) && r.request().method()==='GET'),
      persisted?page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))
        :page.goto(url,{waitUntil:'domcontentloaded'}),
    ]);
    const headers=await reply.request().allHeaders();
    assert(!headers.authorization && !headers.cookie);
    const summary=await data(reply);
    assert.equal(summary.status,expected);
    const panel=page.locator('[data-share-status="'+expected+'"]:visible').first();
    await panel.waitFor();
    if(expected==='ACTIVE') {
      assert(Object.keys(summary).every(k=>allowed.includes(k)) && summary.newItems===1 && summary.reviewItems===0);
      await panel.locator('[data-public-summary]').first().waitFor();
    } else {
      assert.deepEqual(summary,{status:expected});
      assert.equal(await page.locator('[data-public-summary]').count(),0);
    }
    assert(page.url()===url && await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await panel.screenshot({path:join(proof.output,step+'-'+app+'.png'),animations:'disabled'});
    proof.steps.push({app,step,status:expected,restored:persisted});
  };
}

try {
  checkDocker();
  const mysql=containers(['mysql']).mysql;
  assert(mysql?.healthy);
  db=mysql.id;
  assert.equal(phase,after?'AFTER':'REAL');
  browser=await launch();
  if(!existsSync(saved)) {
    assert(!after && rows()[0]===0);
    const receipt=await confirm();
    assert.deepEqual(rows(),[1,1,0,1,1]);
    assert(/^[a-f0-9]{32}$/.test(receipt.ref));
  }
  const info=lstatSync(saved);
  assert(info.isFile() && info.nlink===1 && info.size<1024);
  const {key,preview,date}=readJson(saved);
  assert(/^[a-f0-9]{64}$/.test(preview) && /^[0-9a-zA-Z_.:-]{16,128}$/.test(key)
    && /^\d{4}-\d\d-\d\d$/.test(date));
  const keys=[key,'revoke-control-'+digest(id)];
  stage='owner issue and replay';
  if(after) assert.deepEqual(rows(),[2,2,1,2,2]);
  await signed(owner,async call=>{
    for(const k of keys) {
      const receipt=await call('POST',issue(date),{},[200],k,preview);
      assert(receipt.status==='ACTIVE' && /^[0-9a-f]{32}$/.test(receipt.ref));
      receipts.push(receipt);
    }
    assert.notEqual(receipts[0].ref,receipts[1].ref);
    await call('POST',issue(date),{},[409],keys[0],preview==='0'.repeat(64)?'1'.repeat(64):'0'.repeat(64));
  });
  const [expiring,control]=receipts;
  assert.deepEqual(rows(),[2,2,after?1:0,2,2]);
  await signed(visitor,async call=>{await call('POST',revoke(expiring),{},[404]);});
  const pages=[await anonymous(false),await anonymous(true)];
  const checkBoth=async (receipt,status,step)=>{for(const observe of pages) await observe(receipt,status,step);};
  const withdraw=receipt=>signed(owner,async call=>{
    const result=await call('POST',revoke(receipt),{},[200],'end-'+digest(receipt.ref));
    assert.equal(result.status,'REVOKED');
  });
  if(!after) {
    await checkBoth(control,'ACTIVE','control');
    await withdraw(control);
    await checkBoth(control,'REVOKED','withdrawn');
    await checkBoth(expiring,'ACTIVE','issued');
    for (const [from,to,status] of [['REAL','BEFORE','ACTIVE'],['BEFORE','AT','EXPIRED'],['AT','AFTER','EXPIRED'],
      ['AFTER','REAL','EXPIRED'],['REAL','AFTER','EXPIRED']]) {
      advance(from,to);
      await checkBoth(expiring,status,from+'-to-'+to);
    }
    assert.deepEqual(rows(),[2,2,1,2,2]);
  } else {
    await checkBoth(control,'REVOKED','restarted-control');
    await checkBoth(expiring,'EXPIRED','restarted-expiry');
    await withdraw(expiring);
    await checkBoth(expiring,'REVOKED','final-revocation');
    assert.deepEqual(rows(),[2,2,2,2,2]);
  }
  assert.equal(errors+blocked,0);
  proof.counts={anonymous:proof.steps.length,shares:2,revoked:after?2:1,errors,blocked};
  proof.result='PASS';
} catch(error) {
  proof.stage=stage;
  proof.result='FAIL';
  proof.status=error.message.match(/HTTP (\d{3})$/)?.[1];
  proof.name=error.name;
  proof.frame=error.stack?.match(/local-share-expiry[.]mjs:\d+/)?.[0];
  if(typeof error.actual==='number' && typeof error.expected==='number') {
    proof.actual=error.actual;
    proof.expected=error.expected;
  }
  process.exitCode=1;
} finally {
  await browser?.close();
  writeFileSync(join(dir,'audit-'+Date.now()+'.json'),JSON.stringify(proof,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(proof));
}
