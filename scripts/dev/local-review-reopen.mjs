// L38-01. A fresh --prepare-repair pair, no transport, no historic users.
// Exercise the actual day-zero and scheduled checks; do not add fake work
// to bring a word forward. If not offered at a checkpoint, stop and report.
import assert from 'node:assert/strict';
import { existsSync,lstatSync,mkdtempSync,readFileSync,readdirSync,renameSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { localClient } from './local-learner.mjs';
import { credentials,digest,readRun,runDirectory } from './local-curriculum-fixtures.mjs';
import { checkDocker,containers,docker,run,readJson } from './windows/local.mjs';
import { practiceUnits } from '../content/local-practice-units.mjs';
import { observe } from './local-review-reopen-browser.mjs';

const [id,mode,...extra]=process.argv.slice(2);
assert(!extra.length && (mode==='--verify' || mode==='--readback'));
const verify=mode==='--verify';
const accounts=readRun(id);
const path=file=>join(runDirectory(id),file);
const text=file=>{
  const s=lstatSync(path(file));
  assert(s.isFile() && !s.isSymbolicLink() && s.nlink===1 && s.size<4096);
  return readFileSync(path(file),'utf8').trim();
};
const save=(file,row)=>writeFileSync(path(file),JSON.stringify(row,null,2)+'\n',{flag:'wx',mode:0o600});
assert(text('repair-only.txt')==='D0,D1,D7' && !existsSync(path('transport.txt')) && !existsSync(path('minutes.txt')));
const days=[0,1,8,9,10,17];
const expected=['DELAY_VERIFY_D1','DELAY_VERIFY_D7','MASTERED'];
const localDate=ms=>new Date(ms+28800000).toISOString().slice(0,10);
const proof={mode,records:[]};
let offset=Number(text('day.txt')),stage='scope',index,db,base;
const sql=query=>docker('exec',db,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --raw learning_service -e "$1"','--',query);
const scope=account=>"tenant_id='platform' AND SHA2(principal_id,256)='"+account.owner+"'";
const at=day=>localDate(Date.parse(base)+day*86400000);
const key=(i,d)=>'reopen-'+i+'-'+d+'.json';
const questions=new Map(practiceUnits().flatMap(u=>u.content.gradableQuestions.map(q=>[String(q.itemId),q])));
function answer(question) {
  const fixture=questions.get(String(question.itemId));
  assert(fixture && fixture.stem===question.stem);
  const id=fixture.answerRule.correctOption;
  assert(question.options.some(v=>v.optionId===id));
  return id;
}

function initialize() {
  assert(days.includes(offset));
  checkDocker();
  const mysql=containers(['mysql']).mysql;
  assert(mysql?.healthy);
  db=mysql.id;
  if(!existsSync(path('reopen.json'))) {
    assert(verify && offset===0 && readdirSync(runDirectory(id)).every(n=>['owners.txt','repair-only.txt','day.txt'].includes(n)));
    for (const account of accounts) {
      credentials(account.name);
      assert.equal(sql('SELECT COUNT(*) FROM learning_verified_practice WHERE '+scope(account)),'0');
      assert.equal(sql('SELECT COUNT(*) FROM learning_runtime_plan WHERE '+scope(account)),'0');
    }
    save('reopen.json',{start:localDate(Date.now()),scope:digest(text('owners.txt'))});
  }
  const fixture=readJson(path('reopen.json'));
  assert(fixture.scope===digest(text('owners.txt')));
  base=fixture.start;
  if(verify) assert.equal(localDate(Date.now()),base);
  else assert(offset===17 && accounts.every((_,i)=>existsSync(path(key(i,17)))));
}

async function prepare(client,user) {
  const {call}=client;
  if ((await call('GET','/learning/plans/current')).planId) return;
  stage='weekly calendar';
  const p=await call('GET','/learner/preferences');
  await call('PATCH','/learner/preferences',{expectedStateVersion:p.stateVersion,
    highContrast:p.highContrast,themeMode:p.themeMode,motionMode:p.motionMode,
    uiLocale:p.uiLocale,contentLocale:p.contentLocale,timezone:'Asia/Shanghai',weeklyStudyDays:[1,2,3,4,5,6,7]});
  await client.finish();
  stage='placement';
  const ready=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',user.name,String(user.dailyQuotaMinutes)],{timeout:180000}));
  assert(ready.result==='PASS' && ready.reviewed===10);
  await client.start(user.name);
  assert.equal(digest((await call('GET','/iam/principal/me')).principalId),user.owner);
}
async function settle(call,kind,target,original,stageName) {
  const repair=kind==='repair';
  const path='/learning/practice/'+kind+'/'+target;
  const assignment=await call('POST',path+'/open',{});
  const {question,sessionId,stateVersion,completion,assessed}=assignment;
  assert.equal(String(question.itemId)!==original,repair);
  if(repair) assert.equal(assignment.repairProgress.verificationStage,stageName);
  const correct=answer(question);
  const ref=completion.completionFactRef;
  if(!assessed) {
    const id=question.options.find(o=>(o.optionId===correct)===repair).optionId;
    const reply=await call('POST','/assessment/sessions/'+sessionId+'/attempts',{
      submissionId:'sub_'+ref,expectedStateVersion:stateVersion,
      items:[{itemId:question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[id]}}],
    },[200,201],'answer-'+ref);
    assert.equal(reply.scoreBucket,repair?'FULL':'ZERO');
  }
  const close=repair?path+'/complete':'/learning/tasks/'+target+'/complete';
  const commit=()=>call('POST',close,completion,[200],'settle-'+ref);
  const result=await commit(),replay=await commit();
  assert.equal(result.status,repair?'PASSED':'COMPLETED');
  assert(replay.replayed && result.completedAt===replay.completedAt);
}
async function book(call) {
  const {items}=await call('GET','/mastery/mistakes?includeRepairAvailability=true');
  assert(items.length<=1);
  return items[0];
}

function facts(account) {
  const raw=sql(`SELECT JSON_ARRAY(practice_kind,target_version,question_item_id,curriculum_outcome,
      SHA2(attempt_id,256),SHA2(repair_context_json->>'$.sourceAttempt',256),
      repair_outcome_json->>'$.progress.state',JSON_LENGTH(repair_outcome_json,'$.passes'),
      DATE_FORMAT(settled_at+INTERVAL 8 HOUR,'%Y-%m-%d'),SHA2(receipt_json,256),content_code,content_version_id)
    FROM learning_verified_practice WHERE ${scope(account)} AND settled_at IS NOT NULL
    ORDER BY settled_at,practice_ref`);
  return raw?raw.split('\n').map(line=>JSON.parse(line)):[];
}
function reconcile(user,item,step) {
  const rows=facts(user);
  const expectedCount=step+2+(step>=3?1:0);
  assert.equal(rows.length,expectedCount);
  const attempts=new Set();
  for(const [n,row] of rows.entries()) {
    const [kind,version,question,outcome,attempt,pin,state,passed,date,receipt,code,course]=row;
    assert(!attempts.has(attempt) && /^[0-9a-f]{64}$/.test(attempt) && /^[0-9a-f]{64}$/.test(receipt));
    attempts.add(attempt);
    assert(code===rows[0][10] && course===rows[0][11]);
    const round=Math.floor(n/4),position=n%4;
    assert.equal(date,at(days[round*3+Math.max(0,position-1)]));
    if(!position) {
      assert(kind==='TODAY' && question===item && outcome==='ZERO' && version===round+1);
    } else {
      assert(kind==='REPAIR' && question!==item && state===expected[position-1] && passed===position);
      assert(pin===rows[round*4][4] && version===round*4+position);
    }
  }
  const count=sql('SELECT COUNT(*) FROM b3_learning_interaction WHERE '+scope(user)+" AND action_code='ASSESSMENT_ZERO'");
  assert.equal(count,'1');
  const srs=+sql('SELECT COUNT(*) FROM b25_learning_review WHERE '+scope(user));
  assert.equal(srs,step>=3?2:1);
  const original=digest(JSON.stringify(rows.slice(0,4)));
  if(step>=3) assert.equal(readJson(path(key(index,8))).firstCycleDigest,original);
  return {settled:rows.length,uniqueAttempts:attempts.size,ordinarySrs:srs,logicalMistakes:1,
    ...(step>=2?{firstCycleDigest:original}:{})};
}

async function exercise(user,step) {
  const client=localClient(),{call}=client;
  const cycle=Math.floor(step/3),position=step%3;
  const result={index,day:offset,cycle:cycle+1};
  try {
    stage='login';
    credentials(user.name);
    await client.start(user.name);
    assert.equal(digest((await call('GET','/iam/principal/me')).principalId),user.owner);
    if(offset===0) await prepare(client,user);
    stage='natural allocation';
    const today=await call('GET','/learning/today');
    if(verify) assert.equal(localDate(Date.parse(today.generatedAt)),at(offset));
    let source=await book(call);
    const initial=facts(user);
    const prior=initial.length;
    if(verify && !position && prior===cycle*4) {
      const offered=today.items.filter(t=>t.arrangement==='DUE' && t.taskType==='VOCABULARY_REVIEW'
        && t.practiceTaskId && (cycle ? t.itemId===initial[0][2] && t.stage!=='NEW' : t.stage==='NEW'));
      if(!offered.length) proof.available=today.items.map(t=>({type:t.taskType,stage:t.stage,arrangement:t.arrangement}));
      assert(offered.length>0);
      stage=cycle?'second ordinary ZERO':'first ordinary ZERO';
      await settle(call,'today',offered[0].practiceTaskId,offered[0].itemId);
      source=await book(call);
    }
    const item=String(source.itemId),target=String(source.mistakeId);
    assert(/^[1-9]\d*$/.test(item) && /^[1-9]\d*$/.test(target));
    assert.equal(item,facts(user)[0][2]);
    if(verify && facts(user).length===cycle*4+1+position) {
      if(position) {
        stage='scheduled '+position;
        const matches=today.items.filter(t=>t.itemId===item && t.arrangement==='DUE');
        assert.equal(matches.length,1);
        assert(matches[0].practiceKind==='repair' && matches[0].practiceTargetId===target);
        assert.equal(source.repairProgress.isDue,true);
        await settle(call,'repair',target,item,position===1?'D1':'D7');
      } else if(!cycle) {
        stage='first correction';
        assert.equal(source.variantStatus,'AVAILABLE');
        await settle(call,'repair',target,item,'IMMEDIATE_REPAIR');
      } else {
        stage='reopen readback';
        assert(source.mistakeStatus==='REOPENED' && source.variantStatus==='AVAILABLE');
        assert(source.repairProgress.stateVersion>4 && source.repairProgress.verificationStage==='IMMEDIATE_REPAIR');
        const repeated=await book(call);
        assert.deepEqual(repeated.repairProgress,source.repairProgress);
        stage='UI correction';
        result.output=mkdtempSync(join(tmpdir(),'reopen-zero-'));
        result.screens=await observe(user,index,item,target,'REOPENED',answer,result.output);
      }
    }
    stage='book after correction';
    const updated=await book(call);
    assert.equal(updated.mistakeId,source.mistakeId);
    assert.equal(updated.mistakeStatus,expected[position]);
    assert.equal(updated.repairProgress.workflowState,expected[position]);
    if(position!==2) {
      assert.equal(updated.repairProgress.scheduledDueLocalDate,at(days[step+1]));
      assert(!updated.repairProgress.isDue);
    }
    result.workflow=updated.mistakeStatus;
    result.version=updated.repairProgress.stateVersion;
    if(!verify || offset===17) {
      stage='double mastery screens';
      result.output=mkdtempSync(join(tmpdir(),'reopen-closed-'));
      result.screens=await observe(user,index,item,target,'MASTERED',null,result.output);
    }
    stage='SQL';
    Object.assign(result,reconcile(user,item,step));
    proof.records.push(result);
    if(verify) save(key(index,offset),result);
  } catch(error) {
    proof.partial=result;
    throw error;
  } finally { await client.finish(); }
}
try {
  initialize();
  for (const [i,day] of days.entries()) {
    if(day<offset) continue;
    if(day>offset) {
      assert(verify && day===days[days.indexOf(offset)+1] && accounts.every((_,n)=>existsSync(path(key(n,offset)))));
      const tmp=path('day-reopen-'+process.pid);
      writeFileSync(tmp,day+'\n',{flag:'wx',mode:0o600});
      renameSync(tmp,path('day.txt'));
      offset=day;
    }
    for (const [n,user] of accounts.entries()) {
      index=n;
      if(verify && existsSync(path(key(n,day)))) continue;
      await exercise(user,i);
      if(verify) await wait([0,9,17].includes(offset)?15000:8000);
    }
  }
  proof.result='PASS';
} catch(e) {
  proof.result='FAIL';
  proof.stage=stage;
  proof.offset=offset;
  proof.index=index;
  proof.detail=e.detail;
  proof.error=e.name;
  proof.line=e.stack?.match(/local-review-reopen[-a-z]*[.]mjs:\d+/)?.[0];
  proof.status=e.message.match(/HTTP (\d{3})$/)?.[1];
  if(typeof e.actual==='number' && typeof e.expected==='number') {
    proof.actual=e.actual;proof.expected=e.expected;
  }
  process.exitCode=1;
}
save('reopen-audit-'+Date.now()+'.json',proof);
console.log(JSON.stringify(proof));
