// L27-02. Two fresh local synthetic identities only. Neither this directory
// nor the assessment clock belongs to a learning-service curriculum run.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { localClient } from './local-learner.mjs';
import { root, run, safeDirectory, secureLocalDirectory } from './windows/local.mjs';

export const route = '/assessment/local-skills';
const hash = text => createHash('sha256').update(text).digest('hex');
const folder = join(root,'.runtime','local-accounts');
export function directory(id) {
  assert.match(id,/^[a-f0-9]{12}$/);
  return join(root,'.runtime','local-skill-repair-'+id);
}
function privateText(file) {
  const info = lstatSync(file);
  assert(info.isFile() && !info.isSymbolicLink() && info.nlink===1 && info.size<4096);
  return readFileSync(file,'utf8').trim();
}
function accounts(id) {
  return ['a','b'].map((label,index)=>({name:'skill-'+id+'-'+label,label,question:index===0?3:0}));
}
export function credentials(name) {
  assert.match(name,/^skill-[a-f0-9]{12}-[ab]$/);
  safeDirectory(folder);
  const {identifier,password} = JSON.parse(privateText(join(folder,name+'.json')));
  assert(new RegExp('^lab-'+name+'-[a-f0-9]{10}@local[.]invalid$').test(identifier)
    && typeof password==='string' && password.length>20 && privateText(join(folder,name+'.registered'))===identifier);
  return {identifier,password};
}
export function readRun(id) {
  const dir=directory(id);
  safeDirectory(dir);
  const hashes=privateText(join(dir,'owners.txt')).split(/\r?\n/);
  const offset=privateText(join(dir,'day.txt'));
  assert(/^[0-9]$/.test(offset) && hashes.length===2 && new Set(hashes).size===2);
  const users=accounts(id).map((account,i)=>{
    credentials(account.name);
    assert(/^[a-f0-9]{64}$/.test(hashes[i]));
    return {...account,owner:hashes[i]};
  });
  return {dir,users,offset:Number(offset)};
}
export async function asOwner(user,execute) {
  const client=localClient();
  credentials(user.name);
  try {
    await client.start(user.name);
    const me=await client.call('GET','/iam/principal/me');
    assert(hash(me.principalId)===user.owner && me.status==='ACTIVE');
    return await execute(client);
  } finally { await client.finish(); }
}
async function prepare(id,resume) {
  const dir=directory(id);
  if (!resume) {
    mkdirSync(dir,{mode:0o700});
    secureLocalDirectory(dir);
    writeFileSync(join(dir,'day.txt'),'0\n',{flag:'wx',mode:0o600});
  }
  safeDirectory(dir);
  assert(!existsSync(join(dir,'owners.txt')) && privateText(join(dir,'day.txt'))==='0');
  const owners=[];
  for (const {name} of accounts(id)) {
    if (owners.length) await wait(12000);
    const client=localClient();
    if (!resume) assert(!existsSync(join(folder,name+'.json')) && !existsSync(join(folder,name+'.registered')));
    try {
      await client.start(name);
      if (!resume) assert(client.calls.some(c=>c.route==='/auth/register' && c.status===201));
      await client.qualify();
      const me=await client.call('GET','/iam/principal/me');
      assert(me.status==='ACTIVE' && /^[a-f0-9-]{36}$/.test(me.principalId));
      const state=await client.call('GET',route);
      assert(state.revision===0 && !state.history.length && !state.active);
      owners.push(hash(me.principalId));
    } finally { await client.finish(); }
  }
  assert(owners[0]!==owners[1]);
  writeFileSync(join(dir,'owners.txt'),owners.join('\n')+'\n',{flag:'wx',mode:0o600});
  readRun(id);
  return {result:'PASS',run:id,directory:dir,owners:2,offset:0};
}

// The original local CET4 fixtures. One different deliberate mistake per owner,
// so a valid variant pin from the other owner must always be rejected.
async function primary(id) {
  const {users,offset}=readRun(id);
  assert.equal(offset,0);
  for (const user of users) {
    await asOwner(user,async client=>{
      const step=async body=>{
        const receipt=await client.call('POST',route,body,[200],hash(id+user.label+JSON.stringify(body)));
        assert.equal(receipt.revision,body.expectedRevision+1);
        return receipt.attemptId;
      };
      const state=await client.call('GET',route);
      assert(state.revision<=6);
      const options=[1,0,2,1];
      options[user.question]=0;
      if (state.revision<6) {
        assert(!state.history.length);
        const attemptId=state.revision===0 ? await step({action:'START',expectedRevision:0,paper:'CET4'}) : state.active.attemptId;
        for (const [question,option] of options.entries()) {
          if (state.revision>question+1) assert.equal(state.active.selections[question],option);
          else await step({action:'CHOOSE',expectedRevision:question+1,attemptId,question,option});
        }
        await step({action:'SUBMIT',expectedRevision:5,attemptId});
      }
      const {revision,unlocked,progress}=await client.call('GET',route+'?include=progress');
      assert(revision===6 && unlocked && progress.exams===1 && progress.mistakes.length===1
        && progress.mistakes[0].question===user.question && progress.mistakes[0].state==='PENDING_RETRY');
    });
    if (user===users[0]) await wait(12000);
  }
  return {result:'PASS',run:id,originals:2,correctPerPaper:3,wrongPerPaper:1};
}

// Both real clients gate the practice room on learning readiness. No ordinary
// practice is answered by this preparation or added to the skill report.
async function ready(id) {
  const {users,offset}=readRun(id);
  assert.equal(offset,0);
  for (const user of users) {
    const proof=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',user.name,'15'],{timeout:180000}));
    assert(proof.result==='PASS' && proof.reviewed===10 && proof.tasks>0);
    if (user===users[0]) await wait(15000);
  }
  return {result:'PASS',run:id,ready:2};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [action,name,...extras]=process.argv.slice(2);
  assert(!extras.length && (action==='--prepare' && name===undefined
    || ['--resume-prepare','--primary','--ready'].includes(action) && /^[a-f0-9]{12}$/.test(name)));
  const id=name ?? randomBytes(6).toString('hex');
  try {
    console.log(JSON.stringify(action==='--primary' ? await primary(id) :
      action==='--ready' ? await ready(id) : await prepare(id,!!name)));
  } catch (e) {
    console.error(JSON.stringify({result:'FAIL',run:id,action,status:e.message.match(/HTTP (\d{3})$/)?.[1],
      error:e.name,line:e.stack?.match(/local-skill-repair-fixtures[.]mjs:(\d+)/)?.[1]}));
    process.exitCode=1;
  }
}
