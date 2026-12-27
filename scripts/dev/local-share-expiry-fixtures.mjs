// L35-01. A completely new pair, no curriculum simulation and no earlier share.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync,lstatSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { localClient } from './local-learner.mjs';
import { digest } from './local-curriculum-fixtures.mjs';
import { root,safeDirectory,secureLocalDirectory,checkDocker,containers,docker,run } from './windows/local.mjs';
import { practiceUnits } from '../content/local-practice-units.mjs';

const accounts=join(root,'.runtime','local-accounts');
const fixtures=id=>['a','b'].map(label=>({label,name:'share-'+id+'-'+label}));
function folder(id) {
  assert.match(id,/^[a-f0-9]{12}$/);
  return join(root,'.runtime','local-share-expiry-'+id);
}
function text(path) {
  const info=lstatSync(path);
  assert(info.isFile() && !info.isSymbolicLink() && info.size<4096 && info.nlink===1);
  return readFileSync(path,'utf8').trim();
}
export function credentials(account) {
  safeDirectory(accounts);
  assert.match(account.name,/^share-[a-f0-9]{12}-[ab]$/);
  const {identifier,password}=JSON.parse(text(join(accounts,account.name+'.json')));
  assert(new RegExp('^lab-'+account.name+'-[a-f0-9]{10}@local[.]invalid$').test(identifier)
    && text(join(accounts,account.name+'.registered'))===identifier && typeof password==='string' && password.length>20);
  return {identifier,password};
}
export function readPair(id) {
  const dir=folder(id);
  safeDirectory(dir);
  const hashes=text(join(dir,'owners.txt')).split(/\r?\n/);
  assert(hashes.length===2 && new Set(hashes).size===2 && hashes.every(v=>/^[a-f0-9]{64}$/.test(v)));
  const users=fixtures(id).map((account,index)=>({...account,owner:hashes[index]}));
  users.forEach(credentials);
  return {dir,users,phase:text(join(dir,'phase.txt'))};
}
export async function signed(account,operation) {
  credentials(account);
  const client=localClient();
  try {
    await client.start(account.name);
    const {principalId}=await client.call('GET','/iam/principal/me');
    assert.equal(digest(principalId),account.owner);
    return await operation(client.call);
  } finally { await client.finish(); }
}

function noHistory(users) {
  checkDocker();
  const mysql=containers(['mysql']).mysql;
  assert(mysql?.healthy && users.length===2 && users.every(u=>/^[a-f0-9]{64}$/.test(u.owner)));
  const query="SELECT COUNT(*) FROM b25_learning_report_share WHERE tenant_id='platform' AND SHA2(principal_id,256) IN ('"
    +users.map(u=>u.owner).join("','")+"')";
  assert.equal(docker('exec',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B learning_service -e "$1"','--',query),'0');
}
async function create(id,resume) {
  const dir=folder(id);
  if(!resume) {
    mkdirSync(dir,{mode:0o700});
    secureLocalDirectory(dir);
    writeFileSync(join(dir,'phase.txt'),'REAL\n',{flag:'wx',mode:0o600});
  }
  safeDirectory(dir);
  assert.equal(text(join(dir,'phase.txt')),'REAL');
  assert(!existsSync(join(dir,'owners.txt')));
  const users=fixtures(id);
  for (const user of users) {
    if(user.label==='b') await wait(15000);
    if(!resume) assert(!existsSync(join(accounts,user.name+'.json')) && !existsSync(join(accounts,user.name+'.registered')));
    const client=localClient();
    try {
      await client.start(user.name);
      if(!resume) assert(client.calls.some(c=>c.route==='/auth/register' && c.status===201));
      await client.qualify();
      const me=await client.call('GET','/iam/principal/me');
      assert(me.status==='ACTIVE' && /^[a-f0-9-]{36}$/.test(me.principalId));
      user.owner=digest(me.principalId);
    } finally { await client.finish(); }
  }
  noHistory(users);
  writeFileSync(join(dir,'owners.txt'),users.map(u=>u.owner).join('\n')+'\n',{flag:'wx',mode:0o600});
  assert.equal(readPair(id).phase,'REAL');
  return {directory:dir,owners:2,previousShares:0};
}
async function ready(id) {
  const {users,phase}=readPair(id);
  assert.equal(phase,'REAL');
  noHistory(users);
  // Only the first learner needs a nonempty report. The other authenticates
  // to verify that cross-owner access is rejected.
  const [user]=users;
  const result=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',user.name,'15'],{timeout:180000}));
  assert(result.result==='PASS' && result.reviewed===10);
  return signed(user,async call=>{
    const today=await call('GET','/learning/today');
    if(today.completedTodayCount===0) {
      const task=today.items.find(item=>item.arrangement==='DUE' && item.practiceTaskId);
      assert(task && /^ltask_due_[1-9]\d+$/.test(task.practiceTaskId));
      const assignment=await call('POST','/learning/practice/today/'+task.practiceTaskId+'/open',{});
      const {question,completion,sessionId,stateVersion}=assignment;
      const ref=completion.completionFactRef;
      if(!assignment.assessed) {
        const local=practiceUnits().flatMap(unit=>unit.content.gradableQuestions).find(q=>String(q.itemId)===task.itemId);
        assert(local && question.stem===local.stem && String(question.itemId)===task.itemId);
        const result=await call('POST','/assessment/sessions/'+sessionId+'/attempts',{
          expectedStateVersion:stateVersion,submissionId:'sub_'+ref,
          items:[{itemId:question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[local.answerRule.correctOption]}}],
        },[200,201],'answer-'+ref);
        assert.equal(result.scoreBucket,'FULL');
      }
      await call('POST','/learning/tasks/'+task.practiceTaskId+'/complete',completion,[200],'settle-'+ref);
    }
    const {period}=await call('GET','/learning/stats/daily-report');
    assert(period.availability==='READY' && period.newItems===1 && period.accuracy===100);
    return {newItems:period.newItems,accuracy:period.accuracy,date:period.periodStart};
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [mode,value,...extra]=process.argv.slice(2);
  assert(!extra.length && (mode==='--prepare' && !value ||
    ['--ready','--resume-prepare'].includes(mode) && /^[a-f0-9]{12}$/.test(value)));
  const id=value??randomBytes(6).toString('hex');
  try {
    const result=mode==='--ready'?await ready(id):await create(id,!!value);
    console.log(JSON.stringify({result:'PASS',mode,id,...result}));
  } catch(e) {
    console.error(JSON.stringify({result:'FAIL',mode,id,error:e.name,status:e.message.match(/HTTP (\d{3})$/)?.[1],
      frame:e.stack?.match(/local-share-expiry-fixtures[.]mjs:\d+/)?.[0]}));
    process.exitCode=1;
  }
}
