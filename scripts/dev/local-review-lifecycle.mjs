// L31-01. Requires a new --prepare-repair pair and two newly created,
// single-partition topics from local-review-topics. Never adopt older runs.
// local-review-lifecycle.mjs <id> --verify | --readback
import assert from 'node:assert/strict';
import { existsSync,lstatSync,readFileSync,readdirSync,renameSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { localClient } from './local-learner.mjs';
import { digest,readRun,runDirectory } from './local-curriculum-fixtures.mjs';
import { checkDocker,containers,docker,run,readJson } from './windows/local.mjs';
import { practiceUnits,workbookPracticeUnits } from '../content/local-practice-units.mjs';
import { observeReminder } from './local-review-lifecycle-browser.mjs';

const [id,mode,...extra]=process.argv.slice(2);
const verify=mode==='--verify';
assert(!extra.length && (verify || mode==='--readback'));
const dir=runDirectory(id);
const accounts=readRun(id);
const path=file=>join(dir,file);
const save=(file,body)=>writeFileSync(path(file),JSON.stringify(body,null,2)+'\n',{flag:'wx',mode:0o600});
function marker(file) {
  const stat=lstatSync(path(file));
  assert(stat.isFile() && stat.nlink===1 && !stat.isSymbolicLink() && stat.size<1000);
  return readFileSync(path(file),'utf8').trim();
}
assert.equal(marker('repair-only.txt'),'D0,D1,D7');
const nonce=marker('transport.txt');
assert.match(nonce,/^[a-f0-9]{16}$/);
let offset=Number(marker('day.txt'));
assert([0,1,8].includes(offset));
const consent='/notifications/local-review/consent';
const refresh='/notifications/local-review/refresh';
const messages='/notifications/messages';
const millis=86400000;
const localDate=instant=>new Date(instant+8*3600000).toISOString().slice(0,10);
const advance=(date,days)=>localDate(Date.parse(date)+days*millis);
const wall=localDate(Date.now());
const manifest='lifecycle-v1.json';
const evidence={mode,phases:[]};
if (verify) evidence.screenshots=mkdtempSync(join(tmpdir(),'review-cycle-'));
let stage='isolation',index,base,db,kafka;
const sql=(schema,query)=>docker('exec',db,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --raw "$1" -e "$2"','--',schema,query);
const countWhere=(schema,table)=>Number(sql(schema,"SELECT COUNT(*) FROM "+table+" WHERE run_id='"+nonce+"'"));
const byOwner=account=>"run_id='"+nonce+"' AND SHA2(principal_id,256)='"+account.owner+"'";
function configure() {
  checkDocker();
  const infra=containers(['mysql','kafka']);
  assert(infra.mysql?.healthy && infra.kafka?.healthy);
  db=infra.mysql.id;
  kafka=infra.kafka.id;
  if (!existsSync(path(manifest))) {
    assert(verify && offset===0 && readdirSync(dir).every(name=>['day.txt','transport.txt','owners.txt','repair-only.txt'].includes(name)));
    assert.equal(countWhere('learning_service','learning_local_review_outbox'),0);
    assert.equal(countWhere('notification_service','notification_local_review_delivery'),0);
    assert.equal(countWhere('notification_service','notification_local_review_refresh'),0);
    save(manifest,{nonce,day:wall,subjects:digest(accounts.map(a=>a.owner).join('|'))});
  }
  const setup=readJson(path(manifest));
  assert(setup.nonce===nonce && setup.subjects===digest(accounts.map(a=>a.owner).join('|')));
  base=setup.day;
  if(verify) assert.equal(wall,base);
}

const questions=new Map(practiceUnits().flatMap(u=>u.content.gradableQuestions.map(q=>[String(q.itemId),q])));
async function question(client,kind,target,correct) {
  assert(kind==='today'?/^ltask_due_[1-9]\d+$/.test(target):/^[1-9]\d+$/.test(target));
  const path='/learning/practice/'+kind+'/'+target;
  const {question,sessionId,completion,assessed,stateVersion}=await client.call('POST',path+'/open',{});
  const item=String(question.itemId);
  if (!questions.has(item)) {
    const {workbooks}=await import('../content/practice-workbooks.mjs');
    for(const u of workbookPracticeUnits(workbooks())) for (const q of u.content.gradableQuestions) questions.set(String(q.itemId),q);
  }
  const local=questions.get(item);
  assert(local && question.stem===local.stem);
  const ref=completion.completionFactRef;
  if(!assessed) {
    const choice=question.options.find(o=>(o.optionId===local.answerRule.correctOption)===correct);
    const score=await client.call('POST','/assessment/sessions/'+sessionId+'/attempts',{
      submissionId:'sub_'+ref,expectedStateVersion:stateVersion,
      items:[{itemId:question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[choice.optionId]}}],
    },[200,201],'answer-'+ref);
    assert.equal(score.scoreBucket,correct?'FULL':'ZERO');
  }
  const close=kind==='today'?'/learning/tasks/'+target+'/complete':path+'/complete';
  const send=()=>client.call('POST',close,completion,[200],'settle-'+ref);
  const receipt=await send();
  const replay=await send();
  assert(replay.replayed && replay.completedAt===receipt.completedAt);
  return receipt;
}
async function book(client) {
  const {items}=await client.call('GET','/mastery/mistakes?includeRepairAvailability=true');
  assert(items.length<=1);
  return items[0];
}

async function setup(client,account) {
  stage='new private fixture';
  const first=await client.call('GET',consent);
  assert(first.available);
  const prefs=await client.call('GET','/notifications/preferences');
  if(!prefs.some(p=>p.category==='REVIEW' && p.channel==='IN_APP')) {
    await client.call('PUT','/notifications/preferences/REVIEW/IN_APP',{
      category:'REVIEW',enabled:true,locale:'zh-CN',consentVersion:1,expectedVersion:0,frequencyPolicy:'IMMEDIATE',
      dndWindow:{startLocalTime:'00:00',endLocalTime:'00:00'},
    },[200,201]);
  }
  if(!first.granted) assert.equal(first.version,0);
  stage='calendar';
  const current=await client.call('GET','/learning/plans/current');
  if(!current.planId) {
    const p=await client.call('GET','/learner/preferences');
    await client.call('PATCH','/learner/preferences',{expectedStateVersion:p.stateVersion,
      highContrast:p.highContrast,themeMode:p.themeMode,motionMode:p.motionMode,
      uiLocale:p.uiLocale,contentLocale:p.contentLocale,timezone:'Asia/Shanghai',weeklyStudyDays:[1,2,3,4,5,6,7]});
    await client.finish();
    stage='placement';
    const result=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',account.name,
      String(account.dailyQuotaMinutes)],{timeout:180000}));
    assert(result.result==='PASS' && result.reviewed===10);
    await client.start(account.name);
    assert(digest((await client.call('GET','/iam/principal/me')).principalId)===account.owner);
  }
  if(!first.granted) {
    stage='explicit browser consent';
    const grant=await observeReminder(account,index,0,false,evidence.screenshots);
    save('lifecycle-consent-'+index+'.json',grant);
  }
}

async function ping(client,expected) {
  const key=randomUUID();
  const again=()=>client.call('POST',refresh,{expectedConsentVersion:1},[200],key);
  const initial=await again();
  assert(initial.status===(expected?'READY':'NO_DUE') && initial.count===expected && !initial.replayed);
  const retry=await again();
  assert(retry.status===initial.status && retry.count===expected && retry.replayed);
}
async function list(client) {
  const rows=await client.call('GET',messages);
  assert(Array.isArray(rows));
  return rows.filter(row=>row.messageId?.startsWith('lr-'));
}
function persisted(account) {
  const lines=sql('notification_service',"SELECT notification_id,queue_version,decision FROM notification_local_review_delivery WHERE "
    +byOwner(account)+' ORDER BY queue_version');
  return lines?lines.split('\n').map(line=>{
    const [id,version,decision]=line.trim().split('\t');
    assert(/^lr-[a-f0-9-]{36}$/.test(id) && decision==='APPLIED');
    return {id,version:+version};
  }):[];
}
async function runOwner(account) {
  const client=localClient();
  try {
    stage='sign in';
    await client.start(account.name);
    assert(digest((await client.call('GET','/iam/principal/me')).principalId)===account.owner);
    if(!offset && verify) await setup(client,account);
    const permission=await client.call('GET',consent);
    assert(permission.available && permission.granted && permission.version===1);
    stage='read queue';
    const daily=await client.call('GET','/learning/today');
    if(verify) assert.equal(localDate(Date.parse(daily.generatedAt)),advance(base,offset));
    let current=await book(client);
    if (!current) {
      assert(verify && offset===0);
      stage='original';
      const task=daily.items.find(i=>i.arrangement==='DUE' && i.practiceTaskId);
      await question(client,'today',task.practiceTaskId,false);
      current=await book(client);
      assert(current && String(current.itemId)===task.itemId && current.variantStatus==='AVAILABLE');
    }
    const expected=offset===0?'DELAY_VERIFY_D1':offset===1?'DELAY_VERIFY_D7':'MASTERED';
    const count=offset===0?0:offset===1?1:2;
    const screens=[];
    const prior=current.repairProgress;
    if(verify && prior?.workflowState!==expected) {
      const target=String(current.mistakeId);
      if(offset) {
        stage='deliver due';
        const check=daily.items.filter(t=>t.itemId===String(current.itemId));
        assert(prior.isDue && prior.verificationStage===(offset===1?'D1':'D7'));
        assert(check.length===1 && check[0].practiceKind==='repair' && check[0].practiceTargetId===target);
        await ping(client,1);
        const rows=await list(client);
        const history=persisted(account);
        assert(history.length===count && rows.length===1 && rows[0].messageId===history.at(-1).id);
        if(index===1) await client.call('PUT',messages+'/'+rows[0].messageId+'/read',{});
        const before=await list(client);
        assert(before.length===1 && before[0].read===(index===1));
        stage='observe due in browser';
        const markerName='lifecycle-before-'+offset+'-'+index+'.json';
        if(!existsSync(path(markerName))) save(markerName,
          await observeReminder(account,index,offset,true,evidence.screenshots));
      } else assert(!prior || prior.verificationStage==='IMMEDIATE_REPAIR');
      stage='complete verification';
      const receipt=await question(client,'repair',target,true);
      assert(receipt.status==='PASSED' && receipt.repairProgress.workflowState===expected);
      current=await book(client);
    }
    const progress=current.repairProgress;
    assert(progress.workflowState===expected && !progress.isDue);
    if(offset!==8) {
      assert.equal(progress.scheduledDueLocalDate,advance(base,offset===0?1:8));
      assert.equal(progress.scheduledDueLocalDate,progress.nominalDueLocalDate);
    }
    // Visibility and read changes must both consult live eligibility, before
    // any additional refresh and with the original consent still granted.
    stage='completed message invisible';
    assert.equal((await list(client)).length,0);
    const stored=persisted(account);
    assert.deepEqual(stored.map(r=>r.version),[2,3].slice(0,count));
    if(verify) {
      for(const {id} of stored) await client.call('PUT',messages+'/'+id+'/read',{},[404]);
      await ping(client,0);
      assert.equal((await list(client)).length,0);
      if(offset) {
        stage='observe completion in browser';
        screens.push(readJson(path('lifecycle-before-'+offset+'-'+index+'.json')));
        screens.push(await observeReminder(account,index,offset,false,evidence.screenshots));
      }
    }
    assert((await client.call('GET',consent)).granted);
    const record={index,offset,state:expected,consentVersion:1,retained:count,visible:0,
      next:progress.scheduledDueLocalDate,oldReadRejected:verify?count:undefined,screens};
    evidence.phases.push(record);
    if(verify) save('lifecycle-'+offset+'-'+index+'.json',record);
  } finally { await client.finish(); }
}

function audit() {
  for(const [index,account] of accounts.entries()) {
    const where=byOwner(account);
    const out=sql('learning_service',"SELECT COUNT(*),COUNT(DISTINCT queue_item_id),COUNT(DISTINCT queue_version),"
      +"SUM(LOCATE(principal_id,CAST(event_json AS CHAR))>0),SUM(CAST(event_json AS CHAR) REGEXP 'password|identifier|Bearer |answerRule|stem|refreshToken|accessToken')"
      +" FROM learning_local_review_outbox WHERE "+where+" AND status='PUBLISHED'");
    assert.deepEqual(out.split('\t').map(Number),[2,1,2,0,0]);
    const inbox=sql('notification_service',"SELECT COUNT(*),SUM(m.notification_status='READ') FROM notification_local_review_delivery d "
      +"JOIN notification_message m ON m.notification_id=d.notification_id AND m.tenant_id=d.tenant_id AND m.subject_id=d.principal_id "
      +"WHERE d.run_id='"+nonce+"' AND SHA2(d.principal_id,256)='"+account.owner+"' AND d.decision='APPLIED'");
    assert.deepEqual(inbox.split('\t').map(Number),[2,2*index]);
    const table=sql('notification_service','SELECT MAX(next_offset) FROM notification_local_review_refresh WHERE '+where);
    assert.equal(+table,2);
    const group='local.phrasestar.inbox.'+nonce+'.'+index;
    const topic='local.phrasestar.reminders.'+nonce+'.'+index;
    const status=docker('exec',kafka,'/opt/kafka/bin/kafka-consumer-groups.sh','--bootstrap-server','127.0.0.1:19092','--describe','--group',group);
    const rows=status.split(/\r?\n/).map(s=>s.trim().split(/\s+/)).filter(row=>row[0]===group);
    assert.equal(rows.length,1);
    assert.deepEqual(rows[0].slice(1,6),[topic,'0','2','2','0']);
  }
  return {published:4,retained:4,readBeforeCompletion:2,visible:0,consentStillGranted:2,offsets:[2,2],lag:0};
}

try {
  configure();
  if(!verify) assert(offset===8 && accounts.every((_,i)=>existsSync(path('lifecycle-8-'+i+'.json'))));
  for (const day of verify?[0,1,8]:[8]) {
    if(day<offset) continue;
    if(day>offset) {
      assert(day===(offset===0?1:8) && accounts.every((_,i)=>existsSync(path('lifecycle-'+offset+'-'+i+'.json'))));
      const temp=path('day-step-'+process.pid);
      writeFileSync(temp,day+'\n',{flag:'wx',mode:0o600});
      renameSync(temp,path('day.txt'));
      offset=day;
    }
    for (const [i,account] of accounts.entries()) {
      index=i;
      if(verify && existsSync(path('lifecycle-'+offset+'-'+index+'.json'))) continue;
      await runOwner(account);
      if(verify) await wait(offset?9000:16000);
    }
  }
  stage='database and offsets';
  evidence.audit=audit();
  evidence.result='PASS';
} catch(error) {
  evidence.result='FAIL';
  evidence.stage=stage;
  evidence.offset=offset;
  evidence.index=index;
  evidence.status=error.message.match(/HTTP (\d{3})$/)?.[1];
  evidence.name=error.name;
  evidence.browser=error.browser;
  if(typeof error.actual==='number' && typeof error.expected==='number') {
    evidence.actual=error.actual;
    evidence.expected=error.expected;
  }
  evidence.line=error.stack?.match(/local-review-lifecycle[.]mjs:(\d+)/)?.[1];
  process.exitCode=1;
}
save('lifecycle-audit-'+Date.now()+'.json',evidence);
console.log(JSON.stringify(evidence));
