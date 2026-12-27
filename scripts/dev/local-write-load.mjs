// L18-03. Bounded authenticated practice writes to the synthetic ledger only. No operator URLs or identities.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { localClient } from './local-learner.mjs';
import { gatewayOrigin } from './local-iam.mjs';
import { checkDocker,containers,run } from './windows/local.mjs';
import { distribution } from './local-readiness-load.mjs';
assert.equal(process.argv.length,2);
assert.equal(gatewayOrigin,'http://127.0.0.1:18070');
checkDocker();
const db=containers(['mysql']).mysql;
assert.ok(db?.healthy);
const path='/games/local/rounds';
const subjects=[];
const runId=randomBytes(5).toString('hex');
const stats=[];
const clients=[];
const rounds=6, parallel=4;
async function measure(method,iteration,action,fn) {
  const start=performance.now();
  const value=await fn();
  stats.push({method,iteration,action,ms:performance.now()-start,outcome:'ok'});
  return value;
}
async function exercise(client) {
  for (let iteration=0; iteration<rounds;iteration++) {
    const startKey = randomUUID();
    const post=(body,key)=>measure('write',iteration,body.action,()=>client.call('POST',path,body,[200],key));
    const [a,b]=await Promise.all([0,1].map(()=>post({action:'START',gameCode:'WORD_MATCH'},startKey)));
    assert.deepEqual(a,b);
    assert.equal(a.state,'RUNNING');
    assert.equal(a.seq,1);
    const paused=await post({action:'PAUSE',sessionId:a.sessionId,expectedSeq:a.seq},randomUUID());
    assert.equal(paused.state,'PAUSED');
    const read=()=>measure('read',iteration,'READ',()=>client.call('GET',path));
    assert.deepEqual(await read(),paused);
    const endKey=randomUUID();
    const close={action:'ABANDON',sessionId:a.sessionId,expectedSeq:paused.seq};
    const [first,replay]=await Promise.all([post(close,endKey),post(close,endKey)]);
    assert.deepEqual(first,replay);
    assert.equal(first.state,'ABANDONED');
    assert.deepEqual(await read(),first);
  }
}
try {
  for (let n=0;n<parallel;n++) {
    const client=localClient();
    clients.push(client);
    await client.start('load-'+runId+'-'+n);
    await client.qualify();
    const {principalId}=await client.call('GET','/iam/principal/me');
    subjects.push(createHash('sha256').update(principalId).digest('hex'));
  }
  assert.equal(new Set(subjects).size,parallel);
  const start=performance.now();
  const completed=await Promise.allSettled(clients.map(exercise));
  const elapsed=performance.now()-start;
  assert.ok(completed.every(result=>result.status==='fulfilled'));
  const where=' SHA2(subject_id,256) IN ('+subjects.map(d=>"'"+d+"'").join(',')+')';
  const facts=run('docker',['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B gamification_service'], {
    input:"SELECT COUNT(*) FROM gamification_idempotency_record WHERE "+where+" AND response_type='LOCAL_GAME_V1';"+
      "SELECT COUNT(*) FROM gamification_feature_state WHERE "+where+" AND feature_key LIKE 'local-game-award:%';"+
      "SELECT COUNT(*) FROM gamification_feature_state WHERE "+where+" AND feature_key='local-game-v1' AND state_json->>'$.state'='ABANDONED';"
  }).split(/\r?\n/).map(Number);
  assert.deepEqual(facts,[parallel*rounds*3,0,parallel]);
  assert.equal(stats.length,parallel*rounds*7);
  const writes=stats.filter(r=>r.method==='write'),reads=stats.filter(r=>r.method==='read');
  const byAction = Object.fromEntries(['START','PAUSE','ABANDON'].map(action=>{
    const rows=writes.filter(row=>row.action===action)
    const first=rows.filter(row=>row.iteration===0)
    const later=rows.filter(row=>row.iteration>0)
    assert.equal(first.length,parallel*(action==='PAUSE'?1:2))
    assert.equal(later.length,first.length*(rounds-1))
    return [action,{first:distribution(first),later:distribution(later)}]
  }));
  console.log(JSON.stringify({result:'PASS',scope:'SYNTHETIC_LOCAL_GAMES',accounts:parallel,
    maxInFlight:parallel*2,requests:stats.length,errors:0,elapsedMs:Math.round(elapsed),requestsPerSecond:Math.round(10000*stats.length/elapsed)/10,
    writes:distribution(writes),reads:distribution(reads),byAction,durableCommands:facts[0],replayWrites:writes.length-facts[0],awards:facts[1]}));
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',name:error.name,successes:stats.length,
    lastStatuses:clients.map(c=>c.calls.at(-1)?.status),line:error.stack?.split('\n').find(l=>l.includes('local-write-load.mjs:'))}));
  process.exitCode=1;
} finally {
  for(const client of clients) await client.finish();
}
