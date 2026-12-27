// L27-02: run local-skill-repair-fixtures.mjs --prepare, then --ready <id>
// and --primary <id>. Run this file with <id> 0. Restart the supervised
// local stack with ASSESSMENT_LOCAL_SKILL_REPAIR_CLOCK_ENABLED=true and
// ASSESSMENT_LOCAL_SKILL_REPAIR_CLOCK_DIRECTORY=<the private absolute path>.
// Verify <id> 0 --read-boundary. Run days 1,2,7,8,9 in order, one at a time.
// Only this pair's REPAIR/progress clock advances. This is the standalone
// 24h/7d skill convention, not the configured learning calendar (BC-048).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, renameSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { launch, login } from './local-skill-repair-browser.mjs';
import { readRun, asOwner, route } from './local-skill-repair-fixtures.mjs';
import { root, readJson, run, checkDocker, containers } from './windows/local.mjs';

const [id,value,mode,...others]=process.argv.slice(2);
const boundaries=[0,1,2,7,8,9];
const day=Number(value), readOnly=mode==='--read-boundary';
assert(boundaries.includes(day) && value===String(day) && (!mode || readOnly) && !others.length);
const {dir,users,offset}=readRun(id);
const previous=boundaries[boundaries.indexOf(day)-1];
assert(offset===day || !readOnly && offset===previous);
const path=n=>join(dir,'day-'+n+'.json');
if (readOnly) assert(existsSync(path(day)));
// There is no automatic forward skip, duplicate run or clock reset.
else assert(!existsSync(path(day)) && (!day || readJson(path(previous)).day===previous));
const schedule={
  a:[ [0,0,true],[1,1,true],[8,2,true] ],
  b:[ [0,0,true],[1,1,false],[1,0,true],[2,1,true],[9,2,true] ],
};
const labels=['PENDING_RETRY','DELAY_VERIFY_D1','DELAY_VERIFY_D7','MASTERED'];
const edition=join(root,'services/content-service/src/main/resources/local-skills');
const variants=readJson(join(edition,'repair-v1.json')).CET4;
const originals=readJson(join(edition,'local-skills-v1.json')).papers.CET4;
const millis=86400000;
const output=mkdtempSync(join(tmpdir(),'skill-repair-'));
const counters={writes:0,errors:0,warnings:0,blocked:0,failed:[],replayed:0,earlyOrStale:0,crossOwner:0};
let db,browser,phase='database',profile;
const result={day,readOnly,profiles:[],counters,output};
const expected=user=>schedule[user.label].filter(([at])=>at<=day);
const sql=(schema,query)=>run('docker',['exec','-i',db,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --raw '+schema],{input:'SET TRANSACTION READ ONLY; START TRANSACTION; '+query+'; ROLLBACK;'});

function facts(user) {
  // Only sanitized metadata for these synthetic identities. No live exam
  // questions, options, free text, idempotency keys or owner IDs in evidence.
  const rows=sql('assessment_service',`SELECT JSON_ARRAY(a.activity,a.revision,a.completed_ms,
    a.result_json->>'$.question',a.result_json->>'$.matched',a.result_json->>'$.variantRef',
    a.result_json->>'$.rulePin',a.result_json->>'$.expired',a.result_json->>'$.correct',
    (SELECT COUNT(*) FROM assessment_outbox_event e WHERE e.aggregate_id=a.attempt_id
      AND e.event_name='learning.practice.completed.v1' AND e.status='RECORDED'),
    (SELECT COUNT(*) FROM assessment_outbox_event e WHERE e.aggregate_id=a.attempt_id))
    FROM assessment_local_skill_attempt a WHERE a.tenant_id='platform'
    AND SHA2(a.principal_id,256)='${user.owner}' ORDER BY a.revision`).split('\n').map(line=>JSON.parse(line));
  const [paper,revision,,,,,,expired,correct,recorded,emitted]=rows.shift();
  assert(paper==='CET4' && revision===6 && expired==='false' && correct==='3' && recorded===1 && emitted===1);
  const steps=expected(user);
  assert(rows.length<=steps.length);
  const pins=new Set(),rules=new Map();
  let stage=0,wrong=1,passed=0,next=null;
  for (const [i,[activity,revision,at,question,matched,pin,rule,,,,events]] of rows.entries()) {
    const [,variant,ok]=steps[i];
    assert(activity==='REPAIR' && revision===7+i && +question===user.question && matched===String(ok)
      && events===0 && variant===stage && Number.isSafeInteger(at) && (!next || at>=next));
    assert(/^[a-f0-9]{64}$/.test(pin) && !pins.has(pin) && /^[a-f0-9]{64}$/.test(rule));
    pins.add(pin);
    if (rules.has(variant)) assert.equal(rules.get(variant),rule);
    rules.set(variant,rule);
    assert.equal(new Set(rules.values()).size,rules.size);
    stage=ok?stage+1:0;
    if (!ok) wrong++;
    else passed++;
    next=stage===1 ? at+millis : stage===2 ? at+7*millis : null;
  }
  return {repairs:rows.length,matched:passed,wrong,revision:6+rows.length,stage,nextAt:next,
    state:labels[stage],distinctRules:rules.size,completedAt:rows.map(r=>r[2])};
}

function untouched() {
  const hashes=users.map(user=>"'"+user.owner+"'").join(',');
  for (const [schema,key,tables] of [
    ['learning_service','principal_id',['b3_learning_interaction','learning_verified_practice',
      'b25_learning_review','learning_practice_signal']],
    ['gamification_service','subject_id',['reward_grant','xp_ledger']],
  ]) {
    const query=tables.map(table=>'SELECT COUNT(*) FROM '+table+" WHERE tenant_id='platform' AND SHA2("+key+",256) IN ("+hashes+')').join(';');
    assert.deepEqual(sql(schema,query).split(/\s+/),tables.map(()=>'0'));
  }
}

function validate(user,data,f) {
  const p=data.progress;
  assert(data.unlocked && data.revision===f.revision && p.exams===1 && p.expired===0
    && !p.writings && !p.dictations && p.repairs===f.repairs && p.repairMatches===f.matched);
  assert(Math.abs(p.serverNow-Date.now()-day*millis)<120000);
  assert.equal(p.skills.reduce((n,s)=>n+s.correct,0),3);
  assert.equal(p.skills.reduce((n,s)=>n+s.total,0),4);
  assert.equal(p.mistakes.length,1);
  const item=p.mistakes[0];
  assert(item.paper==='CET4' && item.question===user.question && item.skill===originals[user.question].skill
    && item.wrongCount===f.wrong && item.state===f.state);
  if (f.nextAt!==null) assert.equal(item.nextAt,f.nextAt);
  if (f.stage===3) assert.equal(item.nextAt,undefined);
  const due=f.stage===0 || f.nextAt!==null && p.serverNow>=f.nextAt;
  assert.equal(item.due,due);
  if (due) {
    const group=variants[user.question];
    assert.equal(new Set([originals[user.question].stem,...group.map(v=>v.stem)]).size,4);
    const {skill,stem,options}=group[f.stage];
    assert.deepEqual(item.exercise,{skill,stem,options});
    assert.match(item.variantRef,/^[a-f0-9]{64}$/);
  } else assert(!item.exercise && !item.variantRef);
}

async function exercise(user,index) {
  profile=user.label;
  phase='history';
  let f=facts(user);
  const target=expected(user);
  assert(f.repairs>=target.filter(([at])=>at<day).length);
  if (readOnly) assert.equal(f.repairs,target.length);
  const app=(index+(day===1 || day===9 ? 1 : 0))%2 ? 'h5' : 'web';
  const list=[];
  phase=app+' login';
  const practice=await login(browser,user,app,counters);
  try {
    phase=app+' practice';
    let data=await practice.practice();
    validate(user,data,f);
    await practice.check(data,false,output,'before');
    while (!readOnly && f.repairs<target.length) {
      const [at,variant,ok]=target[f.repairs];
      assert(at===day && data.progress.mistakes[0].due && f.stage===variant);
      const rule=variants[user.question][variant];
      const choice=rule.options.indexOf(rule.reference);
      assert(choice>=0);
      phase=app+' '+f.state+' submit';
      const sent=await practice.submit(data,ok?choice:(choice+1)%3);
      list.push(sent);
      data=sent.result;
      const updated=facts(user);
      assert.equal(updated.repairs,f.repairs+1);
      f=updated;
      validate(user,data,f);
      await practice.check(data,false,output,'receipt-'+f.repairs);
    }
    assert.equal(f.repairs,target.length);
    assert(!data.progress.mistakes[0].due);
    for (const other of [app,app==='web'?'h5':'web']) {
      phase=other+' report';
      const report=other===app ? practice : await login(browser,user,other,counters);
      try {
        const observed=await report.report();
        validate(user,observed,f);
        await report.check(observed,true,output,'report');
      } finally { if (other!==app) await report.close(); }
    }
  } finally { await practice.close(); }
  if (list.length) {
    phase='replay';
    await asOwner(user,async client=>{
      for (const {key,body,result:after} of list) {
        const receipt=await client.call('POST',route,body,[200],key);
        assert.equal(receipt.revision,after.revision);
        counters.replayed++;
        await client.call('POST',route,{...body,expectedRevision:f.revision},[409]);
        counters.earlyOrStale++;
      }
    });
    // The other owner has a different original, including at pending stages.
    phase='owner rejection';
    await asOwner(users[1-index],async client=>{
      const {revision}=await client.call('GET',route);
      await client.call('POST',route,{...list[0].body,expectedRevision:revision},[409]);
      counters.crossOwner++;
    });
    assert.deepEqual(facts(user),f);
  }
  result.profiles.push({profile,app,...f,readbacks:['web','h5']});
}

try {
  checkDocker();
  const mysql=containers(['mysql']).mysql;
  assert(mysql?.healthy);
  db=mysql.id;
  if (day!==offset) {
    const prior=readJson(path(previous));
    assert(prior.result==='PASS' && prior.profiles.length===2);
    for (const [i,user] of users.entries()) {
      const {profile,app,readbacks,...proven}=prior.profiles[i];
      assert.equal(profile,user.label);
      assert(['web','h5'].includes(app));
      assert.deepEqual(readbacks,['web','h5']);
      assert.deepEqual(facts(user),proven);
    }
    const file=join(dir,'day.txt'), tmp=file+'.'+process.pid;
    const stat=lstatSync(file);
    assert(stat.isFile() && stat.nlink===1 && !stat.isSymbolicLink());
    writeFileSync(tmp,day+'\n',{mode:0o600,flag:'wx'});
    renameSync(tmp,file);
  }
  browser=await launch();
  for (const [i,user] of users.entries()) {
    if (i) await wait(12000);
    await exercise(user,i);
  }
  phase='final audit';
  if (readOnly) assert.deepEqual(result.profiles,readJson(path(day)).profiles);
  untouched();
  assert.equal(counters.blocked+counters.errors+counters.warnings+counters.failed.length,0);
  result.mainLearningAndRewards=0;
  result.recordedExamEvents=users.length;
  result.recordedRepairEvents=0;
  result.result='PASS';
} catch (e) {
  result.result='FAIL';
  result.phase=phase;
  result.profile=profile;
  result.status=e.message.match(/HTTP (\d{3})$/)?.[1];
  result.error=e.name;
  result.frame=e.stack?.match(/local-skill-repair[-a-z]*[.]mjs:[0-9]+/)?.[0];
  process.exitCode=1;
} finally {
  await browser?.close();
  const file=result.result==='PASS' && !readOnly ? path(day) : join(dir,'audit-'+day+'-'+Date.now()+'.json');
  writeFileSync(file,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(result));
}
