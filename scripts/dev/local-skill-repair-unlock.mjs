// L29-01. No test clock: keep one natural 180s timeout on the old binary,
// verify its immutable receipt after restart, then repeat on a fresh owner.
// --prepare, --legacy <id>, restart, --history <id>, --fixed <id>,
// --qualify <id>, --readback <id>. Run steps serially on the loopback stack.
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { existsSync,lstatSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { localClient } from './local-learner.mjs';
import { route } from './local-skill-repair-fixtures.mjs';
import { checkDocker,containers,docker,readJson,root,safeDirectory,secureLocalDirectory } from './windows/local.mjs';

const [mode,name,...other]=process.argv.slice(2);
const fresh=mode==='--prepare';
assert(!other.length && (fresh ? name===undefined : /^[a-f0-9]{12}$/.test(name)
  && ['--legacy','--history','--fixed','--qualify','--readback','--resume-prepare'].includes(mode)));
const id=name??randomBytes(6).toString('hex');
const dir=join(root,'.runtime','local-skill-unlock-'+id);
const accounts=join(root,'.runtime','local-accounts');
const users=['a','b'].map(label=>({label,alias:'unlock-'+id+'-'+label}));
const hash=value=>createHash('sha256').update(value).digest('hex');
const write=(name,body)=>writeFileSync(join(dir,name),JSON.stringify(body,null,2)+'\n',{flag:'wx',mode:0o600});
const read=name=>{
  const file=join(dir,name),info=lstatSync(file);
  assert(info.isFile() && info.nlink===1 && !info.isSymbolicLink() && info.size<8192);
  return readJson(file);
};
const edition=readJson(join(root,'services/content-service/src/main/resources/local-skills/local-skills-v1.json'));
const proof={mode,id,results:[]};
let phase='prepare',db;
function facts(user) {
  assert.match(user.owner,/^[a-f0-9]{64}$/);
  const sql=`SELECT JSON_ARRAY(s.checkpoint_unlocked+0,s.revision,a.activity,a.revision,
      a.result_json->>'$.correct',a.result_json->>'$.expired',SHA2(a.result_json,256),
      (SELECT COUNT(*) FROM assessment_outbox_event e WHERE e.aggregate_id=a.attempt_id
        AND e.event_name='learning.practice.completed.v1' AND e.status='RECORDED'))
    FROM assessment_local_skill_state s JOIN assessment_local_skill_attempt a
      ON a.tenant_id=s.tenant_id AND a.principal_id=s.principal_id
    WHERE s.tenant_id='platform' AND SHA2(s.principal_id,256)='${user.owner}' ORDER BY a.revision`;
  return docker('exec',db,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --raw assessment_service -e "$1"',
    '--',sql).split('\n').map(line=>JSON.parse(line));
}
async function signed(user,operation) {
  const client=localClient();
  const file=join(accounts,user.alias+'.json');
  if (fresh) assert(!existsSync(file) && !existsSync(join(accounts,user.alias+'.registered')));
  if (user.owner) {
    const mask=new RegExp('^lab-'+user.alias+'-[a-f0-9]{10}@local[.]invalid$');
    assert(mask.test(readJson(file).identifier) && readFileSync(join(accounts,user.alias+'.registered'),'utf8')===readJson(file).identifier);
  }
  try {
    phase='login-'+user.label;
    await client.start(user.alias);
    if (fresh) assert(client.calls.some(c=>c.route==='/auth/register' && c.status===201));
    if (!user.owner) await client.qualify();
    const principal=await client.call('GET','/iam/principal/me');
    assert(principal.status==='ACTIVE' && /^[a-f0-9-]{36}$/.test(principal.principalId));
    const owner=hash(principal.principalId);
    if (!user.owner) user.owner=owner;
    assert.equal(owner,user.owner);
    await operation(client);
  } finally { await client.finish(); }
}
function post(client,body,status=[200]) {
  return client.call('POST',route,body,status,hash(id+'|'+JSON.stringify(body)));
}
async function answerPaper(client,paper,base) {
  let state=await client.call('GET',route);
  if (state.revision===base) {
    await post(client,{action:'START',paper,expectedRevision:base});
    state=await client.call('GET',route);
  }
  assert(state.active?.paper===paper && state.active.status==='RUNNING' && state.revision<=base+5);
  const attemptId=state.active.attemptId;
  for(const [question,item] of edition.papers[paper].entries()) {
    const right=item.options.indexOf(item.reference);
    assert(right>=0);
    const option=question===3 ? (right+1)%3 : right;
    const expectedRevision=base+1+question;
    if (state.revision>expectedRevision) assert.equal(state.active.selections[question],option);
    else await post(client,{action:'CHOOSE',attemptId,question,option,expectedRevision});
  }
  return attemptId;
}
async function timeout(user,client) {
  phase='timeout-'+user.label;
  if ((await client.call('GET',route)).revision===6) return;
  const attemptId=await answerPaper(client,'CET4',0);
  const {active}=await client.call('GET',route);
  assert(active?.attemptId===attemptId && active.remainingMs>0 && active.remainingMs<=180000);
  proof.realRemainingMs=active.remainingMs;
  await wait(active.remainingMs+200);
  const body={action:'SUBMIT',expectedRevision:5,attemptId};
  for(let i=0;i<2;i++) await post(client,body,[200,409]);
  proof.lateStatuses=client.calls.slice(-2).map(r=>r.status);
  assert.equal(proof.lateStatuses[0],proof.lateStatuses[1]);
}
async function verify(user,client,earned) {
  phase='audit-'+user.label;
  const state=await client.call('GET',route);
  const {revision,unlocked,progress}=await client.call('GET',route+'?include=progress');
  const legacy=mode==='--legacy';
  assert.equal(state.revision,revision);
  assert.equal(state.unlocked,earned||legacy);
  assert.equal(unlocked,state.unlocked);
  assert.equal(progress.expired,1);
  assert.equal(progress.exams,earned?2:0);
  assert.equal(progress.mistakes.length,earned?1:0);
  const rows=facts(user);
  assert.equal(rows.length,earned?3:1);
  assert.equal(revision,earned?18:6);
  const [bit,,,firstRevision,score,expired,digest,events]=rows[0];
  assert(firstRevision===6 && score==='3' && expired==='true' && events===1);
  assert.equal(bit,+(earned||user.label==='a'));
  assert(state.history.length===rows.length && state.active===undefined);
  for (const [i,row] of rows.entries()) {
    const item=state.history[rows.length-i-1];
    assert(row[1]===revision && row[2]===item.activity && row[3]===6*(i+1) && row[7]===1);
    assert.equal(+row[4],item.correct);
    assert.equal(row[5],String(item.expired));
  }
  if (!legacy && user.label==='a') assert.equal(digest,read('legacy.json').results[0].originalDigest);
  if (earned) {
    assert.equal(digest,read(user.label==='a'?'history.json':'fixed.json').results[0].originalDigest);
    assert.deepEqual(state.history.map(r=>r.activity),['checkpoint','CET6','CET4']);
    assert(state.history[0].correct===4 && !state.history[0].expired);
    assert(state.history[1].correct===3 && !state.history[1].expired);
  }
  if (!legacy && !earned) {
    await post(client,{action:'START',paper:'checkpoint',expectedRevision:revision},[409]);
    assert.equal((await client.call('GET',route)).revision,revision);
    assert.deepEqual(facts(user),rows);
  }
  proof.results.push({profile:user.label,revision,expired:progress.expired,exams:progress.exams,
    originalScore:+score,originalDigest:digest,storedBit:!!bit,effectiveUnlock:unlocked,
    rejectedEarly:!legacy && !earned,attempts:rows.length,recorded:rows.length});
}
async function qualify(client) {
  phase='earn';
  // Forthcoming successful CET6 attempt must be able to grant a checkpoint.
  const state=await client.call('GET',route);
  if(state.revision<12) {
    const attemptId=await answerPaper(client,'CET6',6);
    await post(client,{action:'SUBMIT',expectedRevision:11,attemptId});
  }
  const earned=await client.call('GET',route);
  assert.equal(earned.unlocked,true);
  if (earned.revision>=18) return;
  if(earned.revision===12) await post(client,{action:'START',paper:'checkpoint',expectedRevision:12});
  const current=await client.call('GET',route);
  assert.equal(current.active?.paper,'checkpoint');
  const attemptId=current.active.attemptId;
  for(const [question,item] of edition.papers.checkpoint.entries()) {
    const option=item.options.indexOf(item.reference);
    assert(option>=0);
    if (current.revision<=13+question) await post(client,{action:'CHOOSE',expectedRevision:13+question,attemptId,question,option});
  }
  await post(client,{action:'SUBMIT',expectedRevision:17,attemptId});
}

try {
  if(fresh) {
    mkdirSync(dir,{mode:0o700});
    secureLocalDirectory(dir);
  }
  safeDirectory(dir);
  safeDirectory(accounts);
  checkDocker();
  const mysql=containers(['mysql']).mysql;
  assert(mysql?.healthy);
  db=mysql.id;
  if (fresh || mode==='--resume-prepare') {
    assert(!existsSync(join(dir,'owners.json')));
    for (const user of users) {
      if(user.label==='b') await wait(15000);
      await signed(user,async client=>assert.equal((await client.call('GET',route)).revision,0));
    }
    assert.notEqual(users[0].owner,users[1].owner);
    write('owners.json',users.map(user=>user.owner));
  } else {
    const owners=read('owners.json');
    assert(owners.length===2 && owners[0]!==owners[1] && owners.every(v=>/^[a-f0-9]{64}$/.test(v)));
    users.forEach((u,i)=>{u.owner=owners[i];});
    const legacy=mode==='--legacy',fixed=mode==='--fixed',both=mode==='--qualify'||mode==='--readback';
    const required=mode==='--history'?'legacy':fixed?'history':mode==='--qualify'?'fixed':mode==='--readback'?'qualify':null;
    if(required) assert.equal(read(required+'.json').result,'PASS');
    for (const user of both?users:[users[fixed?1:0]]) {
      if(both && user.label==='b') await wait(12000);
      await signed(user,async client=>{
        if (legacy||fixed) await timeout(user,client);
        if (mode==='--qualify') await qualify(client);
        await verify(user,client,both);
      });
    }
  }
  proof.result='PASS';
} catch(error) {
  proof.result='FAIL';
  proof.phase=phase;
  proof.status=error.message.match(/HTTP (\d{3})$/)?.[1];
  proof.error=error.name;
  proof.line=error.stack?.match(/local-skill-repair-unlock[.]mjs:(\d+)/)?.[1];
  process.exitCode=1;
}
write(proof.result==='PASS' && mode!=='--readback'?mode.slice(2)+'.json':'audit-'+Date.now()+'.json',proof);
console.log(JSON.stringify(proof));
