// L31-03. Use the completed L31-01 pair and its day-eight learning clock.
// The assessment owner stays on real UTC. The user seals the earlier Beijing
// day, completes an independent protected reading, then requests correction.
// No timestamp, duration, awarded score or identity is supplied by a client.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, lstatSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { localBrowserContext, loginUrl } from './local-browser-policy.mjs';
import { credentials, digest, readRun, runDirectory } from './local-curriculum-fixtures.mjs';
import { localClient } from './local-learner.mjs';
import { gatewayOrigin, learnerOrigin } from './local-iam.mjs';
import { launch } from './local-skill-repair-browser.mjs';
import { checkDocker, containers, docker, readJson, root } from './windows/local.mjs';
import { publishedRows } from './local-workbook-fixtures.mjs';
import { practiceUnits } from '../content/local-practice-units.mjs';

const [id,mode,...others]=process.argv.slice(2);
const readOnly=mode==='--readback';
assert(!others.length && (mode==='--verify' || readOnly));
const [owner,outsider]=readRun(id);
const dir=runDirectory(id);
const marker=file=>{
  const target=join(dir,file),stat=lstatSync(target);
  assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink===1 && stat.size<=8192);
  return readFileSync(target,'utf8').trim();
};
const setup=JSON.parse(marker('lifecycle-v1.json'));
assert(setup.nonce===marker('transport.txt') && setup.subjects===digest(owner.owner+'|'+outsider.owner));
for(let i=0;i<2;i++)assert.equal(JSON.parse(marker('lifecycle-8-'+i+'.json')).state,'MASTERED');
assert.equal(marker('day.txt'),'8');
const date=setup.day;
const iso=ms=>new Date(ms).toISOString();
const beijing=ms=>iso(ms+8*3600000).slice(0,10);
const plus=days=>beijing(Date.parse(date)+days*86400000);
assert(/^20\d\d-\d\d-\d\d$/.test(date) && (readOnly || date===beijing(Date.now())));
const archive='/learning/stats/daily-archives';
const endpoint=gatewayOrigin+'/api/v1'+archive;
const monthUrl='/learning/stats/study-time?include=learning';
const ports=readJson(join(root,'config/local-ports.json'));
const mobileOrigin='http://127.0.0.1:'+ports.services['mobile-h5-dev'].port;
const output=mkdtempSync(join(tmpdir(),'archive-correction-'));
const counters={writes:0,blocked:0,errors:0,warnings:0,archiveMisses:0};
const proof={mode,date,zone:'Asia/Shanghai',learningOffsetDays:8,output,counters};
const readingKey='archive-read-'+digest(id+'|'+date+'|reading').slice(0,32);
const oldPath=join(dir,'archive-original.json');
const latePath=join(dir,'archive-late.json');
let browser,db,phase='setup';
const sql=(schema,q)=>docker('exec',db,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot --batch --raw --skip-column-names "$1" -e "$2"','--',schema,q);
async function withClient(account,run) {
  credentials(account.name);
  const client=localClient();
  try {
    await client.start(account.name);
    const me=await client.call('GET','/iam/principal/me');
    assert.equal(digest(me.principalId),account.owner);
    return await run(client.call);
  } finally { await client.finish(); }
}
const save=(file,row)=>writeFileSync(file,JSON.stringify(row,null,2),{mode:0o600,flag:'wx'});
function reconcile(report,includeLate,monthly=false) {
  const dates=monthly ? "DATE_FORMAT(created_at + INTERVAL 8 HOUR,'%Y-%m')='"+date.slice(0,7)+"'"
    : "DATE(created_at + INTERVAL 8 HOUR)='"+date+"'";
  const [count,unique,fresh,reviews,correct]=sql('learning_service',
    "SELECT COUNT(*),COUNT(DISTINCT idempotency_key),SUM(result_json->>'$.activityKind'='NEW'),"
    +"SUM(result_json->>'$.activityKind'='REVIEW'),SUM(result_json->>'$.correct'='true') FROM b3_learning_interaction "
    +"WHERE tenant_id='platform' AND SHA2(principal_id,256)='"+owner.owner+"' AND action_code='VERIFIED_PRACTICE' "
    +"AND status='ACCEPTED' AND "+dates).split('\t').map(Number);
  assert(count>0 && count===unique && count===fresh+reviews);
  const extra=includeLate?1:0;
  assert.equal(report.newItems,fresh+extra);
  assert.equal(report.reviewItems,reviews);
  assert.equal(report.accuracy,Math.round(100*(correct+extra)/(count+extra)));
}
function lateRecord() {
  const line=sql('assessment_service',`SELECT UNIX_TIMESTAMP(a.created_at)*1000,r.score_bucket,
      JSON_LENGTH(s.items_json),s.owner_snapshot_ref=CONCAT('snap_reading_',s.content_version_id)
    FROM b10_assessment_session s
      JOIN b10_assessment_attempt a ON a.tenant_id=s.tenant_id AND a.principal_id=s.principal_id
        AND a.session_id=s.session_id AND s.last_attempt_id=a.attempt_id
      JOIN b10_assessment_report r ON r.tenant_id=a.tenant_id AND r.principal_id=a.principal_id
        AND r.report_id=s.last_report_id AND r.attempt_id=a.attempt_id
    WHERE s.tenant_id='platform' AND SHA2(s.principal_id,256)='${owner.owner}' AND s.mode='PRACTICE'
      AND s.idempotency_key='${readingKey}' AND s.status='ASSESSED' AND a.status='ASSESSED' AND r.status='READY'`);
  if (!line) return;
  const [at,score,count,protectedPin]=line.split('\t');
  assert(score==='FULL' && count==='1' && protectedPin==='1' && !line.includes('\n'));
  const actual=Math.floor(Number(at));
  assert.equal(beijing(actual),date);
  return {assessmentCompletedAt:iso(actual),assessmentDay:beijing(actual),correct:1,objective:1};
}
async function addReading() {
  phase='late independent reading';
  if (lateRecord()) return;
  // Choose one real, current, locally licensed reading different from the
  // original question used to exercise the reminder workflow.
  const codes=new Set(sql('learning_service',`SELECT DISTINCT content_code FROM learning_verified_practice
    WHERE tenant_id='platform' AND SHA2(principal_id,256)='${owner.owner}'`).split('\n'));
  const available=new Map(publishedRows(db).map(row=>[row[0],row]));
  const unit=practiceUnits().find(u=>!codes.has(u.contentCode) && available.get(u.contentCode)?.[4]===u.content.authorizationEvidenceRef);
  const id=unit.content.items.find(item=>item.definition.skill==='READING').definition.questionIds[0];
  const expected=unit.content.gradableQuestions.find(q=>q.itemId===id);
  const body={contentCode:unit.contentCode,contentVersionId:Number(available.get(unit.contentCode)[1]),mode:'PRACTICE',itemIds:[id]};
  await withClient(owner,async call=>{
    const session=await call('POST','/assessment/sessions',body,[200,201],readingKey);
    assert(session.items.length===1 && String(session.items[0].itemId)===String(id));
    const item=session.items[0];
    assert((item.stem??item.prompt)===expected.stem && item.options.some(o=>o.optionId===expected.answerRule.correctOption));
    const command={expectedStateVersion:session.stateVersion,submissionId:'sub_'+digest(readingKey).slice(0,32),
      items:[{itemId:item.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[expected.answerRule.correctOption]}}]};
    const submit=()=>call('POST','/assessment/sessions/'+session.sessionId+'/attempts',command,[200,201],'answer-'+readingKey);
    const result=await submit();
    assert.equal(result.scoreBucket,'FULL');
    assert.equal((await submit()).attemptId,result.attemptId);
  });
}

async function panel(mobile,permit,run) {
  const app=mobile?'h5':'web';
  phase=app+' login';
  const origin=mobile?mobileOrigin:learnerOrigin;
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1320,height:890},hasTouch:mobile,
    reducedMotion:'reduce'},()=>counters.blocked++);
  let authorized=permit;
  await context.route(endpoint,route=>{
    const req=route.request();
    if(req.method()==='POST' && authorized && !readOnly && req.headers()['idempotency-key']) {
      const body=req.postDataJSON();
      if(Object.keys(body).length===3 && body.date===date && body.reason===authorized &&
          body.expectedVersion===(authorized==='SEAL'?0:1)) {
        authorized=undefined;
        counters.writes++;
        return route.continue();
      }
    }
    return route.fallback();
  });
  try {
    const page=await context.newPage();
    page.setDefaultTimeout(45000);
    page.on('pageerror',()=>counters.errors++);
    page.on('console',msg=>{
      if(msg.type()==='warning') counters.warnings++;
      if(msg.type()==='error' && !(msg.location().url.startsWith(endpoint+'?date=') && /404/.test(msg.text()))) counters.errors++;
    });
    await page.goto(origin+(mobile?'/#/pages/login/login':'/login'));
    assert.equal(new URL(page.url()).origin,origin);
    const auth=credentials(owner.name);
    await page.locator('input[name=identifier]:visible').first().fill(auth.identifier);
    await page.locator('input[name=password]:visible').first().fill(auth.password);
    const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
      page.locator(mobile?'.login-submit':'button[type=submit]').first().click()]);
    assert(signed.ok());
    await page.waitForFunction(()=>!location.href.includes('/login'));
    await page.waitForLoadState('networkidle');
    phase=app+' learning clock';
    await page.goto(origin+(mobile?'/#/pages/b10-report/b10-report?view=daily':'/b2/report'));
    const card=page.locator('[data-local-archive]:visible').first();
    const [monthly]=await Promise.all([page.waitForResponse(r=>r.url()===gatewayOrigin+'/api/v1'+monthUrl && r.request().method()==='GET'),
      card.locator('[data-archive-open]').click()]);
    const time=(await monthly.json()).data;
    const learningDay=time.days.at(-1).date;
    if(!readOnly) assert.equal(learningDay,plus(8));
    proof.learningDay=learningDay;
    const move=async (day,action,version)=>{
      const [reply]=await Promise.all([page.waitForResponse(r=>r.request().method()==='GET'
        && r.url()===endpoint+'?date='+day+(version?'&version='+version:'')),action()]);
      if(reply.status()===404 && !version) { counters.archiveMisses++; return null; }
      assert.equal(reply.status(),200);
      return (await reply.json()).data;
    };
    phase=app+' select sealed date';
    let found;
    if(!mobile) found=await move(date,()=>card.locator('input[type=date]').fill(date));
    else {
      const days=(Date.parse(learningDay)-Date.parse(date))/86400000;
      assert(Number.isInteger(days) && days>=8 && days<30);
      const back=card.locator('button,uni-button').filter({hasText:'前一天'}).first();
      for(let day=days-2;day>=0;day--) found=await move(plus(day),()=>back.click());
    }
    const show=async snapshot=>{
      const region=card.locator('[data-archive-report]');
      await region.waitFor();
      await page.waitForFunction(v=>document.querySelector('[data-archive-report]')?.textContent
        ?.includes('封存版本 '+v),snapshot.reportVersion);
      const text=(await region.innerText()).replace(/\s+/g,' ');
      assert(text.includes(snapshot.date) && text.includes('新学 '+snapshot.newItems)
        && text.includes('复习 '+snapshot.reviewItems) && text.includes(snapshot.accuracy+'%'));
      assert(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1));
      await card.screenshot({path:join(output,app+'-v'+snapshot.reportVersion+'.png')});
    };
    const issue=async ()=>{
      phase=app+' '+permit;
      assert(authorized && !readOnly);
      const [response]=await Promise.all([page.waitForResponse(r=>r.url()===endpoint && r.request().method()==='POST'),
        card.locator('[data-archive-write]').click()]);
      assert.equal(response.status(),200);
      return (await response.json()).data;
    };
    const previous=()=>move(date,()=>card.locator('button,uni-button').filter({hasText:'上一版'}).first().click(),1);
    const latest=()=>move(date,()=>card.locator('[data-archive-read]').click());
    await run({found,show,issue,previous,latest});
  } finally { await context.close(); }
}

function checkVersion(snapshot,n) {
  assert(snapshot.date===date && snapshot.reportVersion===n && snapshot.sealed
    && snapshot.reason===(n===1?'SEAL':'CORRECT') && snapshot.previousVersion===(n===1?null:1));
  assert(/^[0-9a-f]{64}$/.test(snapshot.digest) && /^[0-9a-f]{64}$/.test(snapshot.watermark));
  assert.equal(beijing(Date.parse(snapshot.sealedAt)),plus(8));
}
async function existing({found,show,previous,latest}) {
  assert.deepEqual(found,readJson(latePath));
  await show(found);
  const old=await previous();
  assert.deepEqual(old,readJson(oldPath));
  await show(old);
  assert.deepEqual(await latest(),found);
}
try {
  checkDocker();
  const mysql=containers(['mysql']).mysql;
  assert(mysql?.healthy);
  db=mysql.id;
  browser=await launch();
  if(!readOnly) {
    await panel(false,'SEAL',async ui=>{
      const old=ui.found?.reportVersion===2 ? await ui.previous() : ui.found??await ui.issue();
      checkVersion(old,1);
      await ui.show(old);
      if(!existsSync(oldPath)) save(oldPath,old);
      assert.deepEqual(old,readJson(oldPath));
    });
    await addReading();
    proof.late=lateRecord();
    assert(proof.late);
    await panel(true,'CORRECT',async ui=>{
      checkVersion(ui.found,ui.found.reportVersion);
      const old=readJson(oldPath);
      if(ui.found.reportVersion===1) {
        assert.deepEqual(old,ui.found);
        await ui.show(old);
      }
      const late=ui.found.reportVersion===1?await ui.issue():ui.found;
      checkVersion(late,2);
      assert.equal(late.newItems,old.newItems+1);
      assert.equal(late.reviewItems,old.reviewItems);
      assert.notEqual(late.watermark,old.watermark);
      assert.notEqual(late.digest,old.digest);
      if(!existsSync(latePath)) save(latePath,late);
      await existing({...ui,found:late});
    });
  } else {
    proof.late=lateRecord();
    assert(proof.late);
    await panel(true,null,existing);
  }
  await panel(false,null,existing);
  phase='owner consistency';
  const original=readJson(oldPath),corrected=readJson(latePath);
  reconcile(original,false);
  reconcile(corrected,true);
  // Express the two learning timestamps on the underlying wall clock so
  // their order is comparable to the independent assessment timestamp.
  const shift=proof.learningOffsetDays*86400000;
  proof.wallSeal=iso(Date.parse(original.sealedAt)-shift);
  proof.wallCorrection=iso(Date.parse(corrected.sealedAt)-shift);
  assert(proof.wallSeal<proof.late.assessmentCompletedAt && proof.late.assessmentCompletedAt<proof.wallCorrection);
  const evidence=sql('learning_service',`SELECT report_version,change_reason,snapshot_json->>'$.digest',
    snapshot_json->>'$.watermark' FROM learning_daily_archive WHERE tenant_id='platform'
    AND SHA2(principal_id,256)='${owner.owner}' AND study_day='${date}' ORDER BY report_version`);
  assert.deepEqual(evidence.split(/\r?\n/),[original,corrected].map(row=>[row.reportVersion,row.reason,row.digest,row.watermark].join('\t')));
  await withClient(owner,async call=>{
    assert.deepEqual(await call('GET',archive+'?date='+date+'&version=1'),original);
    assert.deepEqual(await call('GET',archive+'?date='+date+'&version=2'),corrected);
    const month=await call('GET','/learning/stats/study-time?date='+date+'&include=learning');
    assert(month.creditedSeconds===0 && month.learning.availability==='READY');
    reconcile(month.learning,true,true);
    proof.month=month.learning;
    if(!readOnly) await call('POST',archive,{date,reason:'CORRECT',expectedVersion:2},[409]);
    assert.equal((await call('GET','/notifications/messages')).filter(m=>m.messageId?.startsWith('lr-')).length,0);
  });
  await withClient(outsider,async call=>{
    for(const n of [1,2]) await call('GET',archive+'?date='+date+'&version='+n,undefined,[404]);
  });
  assert.equal(counters.errors+counters.blocked+counters.warnings,0);
  proof.snapshots=[original,corrected].map(({reportVersion,previousVersion,newItems,reviewItems,accuracy,sealedAt})=>
    ({reportVersion,previousVersion,newItems,reviewItems,accuracy,sealedAt}));
  proof.result='PASS';
} catch(e) {
  proof.result='FAIL';
  proof.phase=phase;
  proof.status=e.message.match(/HTTP (\d{3})$/)?.[1];
  proof.error=e.name;
  proof.line=e.stack?.match(/local-archive-correction[.]mjs:\d+/)?.[0];
  if(typeof e.actual==='number' && typeof e.expected==='number'){proof.actual=e.actual;proof.expected=e.expected;}
  process.exitCode=1;
} finally {
  await browser?.close();
  save(join(dir,'archive-audit-'+Date.now()+'.json'),proof);
  console.log(JSON.stringify(proof));
}
