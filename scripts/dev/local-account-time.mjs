// BC-065. Explicit loopback integration, two browsers for one synthetic student and one stranger.
// Independent MySQL interval union validates server time, not the client wait duration.
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { localClient } from './local-learner.mjs';
import { checkDocker, containers, run } from './windows/local.mjs';
import assert from 'node:assert/strict';

const [alias, flag] = process.argv.slice(2);
assert.ok(/^timecheck-[a-f0-9]{6,12}$/.test(alias) && [undefined,'--read-only','--recovery','--recovery-read'].includes(flag));
const readOnly=flag==='--read-only'||flag==='--recovery-read';
const recovery=flag==='--recovery'||flag==='--recovery-read';
checkDocker();
const mysql = containers(['mysql']).mysql;
assert.ok(mysql?.healthy);
const a = localClient(), b = localClient(), stranger = localClient();
const url = '/learning/stats/study-time';
let phase = 'login';
const fresh = () => randomUUID().replaceAll('-','');
async function verify(subject) {
  const owner = createHash('sha256').update(subject).digest('hex');
  const rows = run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B learning_service'], {
    input:"SELECT accepted_ms, credited_seconds FROM learning_practice_signal WHERE tenant_id='platform' " +
      "AND SHA2(principal_id,256)='" + owner + "' AND policy_version='P1_SESSION_V1' ORDER BY accepted_ms;"
  });
  const union = new Set();
  const dates = new Set();
  let raw = 0;
  const entries = rows.split(/\r?\n/);
  assert.equal(entries.length,recovery?11:7);
  for (const line of entries) {
    const [end, length] = line.split('\t').map(Number);
    assert.ok(end>0 && length>=0 && length<=15);
    dates.add(new Date(end+8*3600_000).toISOString().slice(0,10));
    raw += length;
    for(let n=1;n<=length;n++) union.add(Math.floor(end/1000)-n);
  }
  assert.ok(raw > union.size && union.size >= 2, 'Expected overlapping credited device times');
  // This single-task fixture is a single Beijing learning day. On a later
  // restart request that same window, never the current wall-clock day.
  assert.equal(dates.size,1,'Use a fresh single-day timing fixture');
  const [date]=dates;
  const monday=new Date(date+'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const weekStart=monday.toISOString().slice(0,10);
  for (const device of [a,b]) {
    const month = await device.call('GET',url+'?date='+date);
    assert.equal(month.policy,'P1_SESSION_V1');
    assert.equal(month.creditedSeconds,union.size);
    assert.equal(month.days.reduce((n,d)=>n+d.creditedSeconds,0),union.size);
    for (const type of ['daily','weekly']) {
      const query=type==='daily'?'?date='+date:'?weekStart='+weekStart;
      const report = await device.call('GET','/learning/stats/'+type+'-report'+query);
      assert.equal(report.periodStart,type==='daily'?date:weekStart);
      assert(date>=report.periodStart&&date<report.periodEndExclusive);
      assert.equal(report.period.durationStatus,'COUNTED');
      assert.equal(report.period.activeMillis,union.size*1000);
      assert.equal(report.period.newItems+report.period.reviewItems,1);
    }
  }
  return {result:'PASS',date,weekStart,signals:entries.length,rawSeconds:raw,creditedSeconds:union.size,readOnly,recovery};
}

try {
  for (const client of [a,b]) await client.start(alias);
  const subject = (await a.call('GET','/iam/principal/me')).principalId;
  if (!readOnly) {
    await stranger.start('time-observer');
    await stranger.qualify();
    phase='open';
    const today = await a.call('GET','/learning/today');
    assert.equal(today.completedTodayCount,0,'Start a fresh synthetic timecheck fixture');
    const task = today.items.find(q=>q.arrangement==='DUE');
    const id = encodeURIComponent(task.practiceTaskId);
    const open = device=>device.call('POST','/learning/practice/today/'+id+'/open',{});
    const assignment = await open(a);
    assert.equal((await open(b)).sessionId,assignment.sessionId);
    const ref = assignment.completion.completionFactRef;
    const stream1 = fresh(), stream2 = fresh();
    const input = (stream,sequence,kind)=>({practiceRef:ref,stream,sequence,kind});
    const post = (device,signal,key=randomUUID(),status=200)=>device.call('POST',url,signal,[status],key);
    phase='unauthorized and invalid';
    const first = input(stream1,1,'INTERACTION');
    await post(stranger,first,randomUUID(),404);
    await post(a,{...first,creditedSeconds:900},randomUUID(),400);
    await post(a,input(stream1,2,'HEARTBEAT'),randomUUID(),409);
    phase='concurrent devices';
    const key = randomUUID();
    const [start] = await Promise.all([post(a,first,key),post(b,input(stream2,1,'INTERACTION'))]);
    assert.deepEqual(await post(a,first,key),start);
    await post(a,input(stream1,2,'HEARTBEAT'),key,409);
    await wait(2700);
    const [blur,pause] = await Promise.all([post(a,input(stream1,2,'BLUR')),post(b,input(stream2,2,'PAUSE'))]);
    assert.ok(blur.creditedSeconds>=2 && pause.creditedSeconds>=2);
    await wait(1200);
    assert.equal((await post(a,input(stream1,3,'HEARTBEAT'))).creditedSeconds,0);
    const finalKey = randomUUID();
    const stop = input(stream1,4,'STOP');
    const closed = await post(a,stop,finalKey);
    await post(b,input(stream2,3,'STOP'));
    if (recovery) {
      phase='interrupted signals';
      const reconnect=(signal,key,status=200)=>a.call('POST',url+'?recover=true',signal,[status],key);
      assert.deepEqual(await reconnect(first,key),start);
      await reconnect(input(stream1,2,'HEARTBEAT'),key,409);
      const stream3=fresh();
      await post(a,input(stream3,1,'INTERACTION'));
      await wait(2100);
      const lost=input(stream3,2,'HEARTBEAT'), lostKey=randomUUID();
      const receipt=await reconnect(lost,lostKey);
      assert.equal(receipt.creditedSeconds,0);
      assert.deepEqual(await post(a,lost,lostKey),receipt);
      await wait(1100);
      assert.equal((await post(a,input(stream3,3,'INTERACTION'))).creditedSeconds,0);
      assert.equal((await reconnect(input(stream3,4,'STOP'),randomUUID())).creditedSeconds,0);
    }
    phase='submit';
    const q=assignment.question;
    const answer={expectedStateVersion:assignment.stateVersion,submissionId:'sub_'+ref,
      items:[{itemId:q.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[q.options[0].optionId]}}]};
    await a.call('POST','/assessment/sessions/'+encodeURIComponent(assignment.sessionId)+'/attempts',
      answer,[200,201],'answer-'+ref);
    await a.call('POST','/learning/tasks/'+id+'/complete',assignment.completion,[200],'settle-'+ref);
    assert.deepEqual(await post(a,stop,finalKey),closed);
    await post(a,input(fresh(),1,'INTERACTION'),randomUUID(),409);
    assert.equal((await stranger.call('GET',url)).creditedSeconds,0);
  }
  phase='reconcile';
  console.log(JSON.stringify(await verify(subject)));
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',phase,name:error.name,statuses:[a,b,stranger].map(c=>c.calls.at(-1)?.status),
    line:error.stack?.split('\n').find(s=>s.includes('local-account-time.mjs:'))}));
  process.exitCode=1;
} finally {
  for (const client of [a,b,stranger]) await client.finish();
}
