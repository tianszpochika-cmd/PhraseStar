// Follow one server-assigned queue. Do not pay down tomorrow's deferred items on a rerun.
import { randomUUID } from 'node:crypto';
import { localClient } from './local-learner.mjs';
import { verifyBudget } from './local-minute-budget.mjs';
import assert from 'node:assert/strict';

const [name, option] = process.argv.slice(2);
assert.ok(name && (!option || option === '--share'));
const client = localClient();
const { call } = client;
const stats = { attempted:0, completed:0, sharedAndRevoked:false };
let stage = 'login';
async function shareAndRevoke(digest) {
  assert.match(digest,/^[0-9a-f]{64}$/);
  const key = randomUUID();
  const issue = () => call('POST','/learning/reports/DAILY/shares',{},[200,201],key,digest);
  const {ref} = await issue();
  assert.ok(typeof ref==='string' && /^[0-9a-f]{32}$/.test(ref));
  const publicPath = '/public/learning/report-shares/' + ref;
  const visitor = localClient();
  try {
    assert.ok((await issue()).ref === ref, 'Repeated share should return same reference');
    const view = await visitor.call('GET',publicPath);
    assert.ok(view?.status === 'ACTIVE' && !/"(principalId|sessionId|accountId|identifier|email|phone)"\s*:/.test(JSON.stringify(view)),
      'Unexpected public report fields');
  } finally {
    await call('POST','/learning/report-shares/' + ref + '/revoke',{},[200,204]);
  }
  const closed = await visitor.call('GET',publicPath);
  assert.ok(closed?.status === 'REVOKED' && Object.keys(closed).length === 1, 'Revoked share still exposes data');
  stats.sharedAndRevoked = true;
}

try {
  await client.start(name);
  const before = await call('GET','/learning/today');
  assert.ok(before.planId, 'Run local-first-day with this fixture first');
  const preview = option === '--share' ? await call('GET','/learning/stats/daily-report') : null;
  const remaining = Math.max(0, Math.floor(before.targetMinutes / 5) - before.completedTodayCount);
  if (before.dailyBudget) verifyBudget(before);
  const due=before.items.filter(item=>item.arrangement==='DUE');
  const assigned=before.dailyBudget?due:due.slice(0,remaining);
  stats.deferred = before.deferredCount;
  for (const item of assigned) {
    stage = 'open';
    const repair=item.practiceKind==='repair';
    const id=encodeURIComponent(repair?item.practiceTargetId:item.practiceTaskId);
    const assignment=await call('POST','/learning/practice/'+(repair?'repair':'today')+'/'+id+'/open',{});
    if (repair) {
      assert.equal(assignment.targetId,item.practiceTargetId);
      assert.notEqual(String(assignment.question.itemId),String(item.itemId));
    } else assert.equal(String(assignment.question.itemId),String(item.itemId));
    const ref=assignment.completion.completionFactRef;
    if (!assignment.assessed) {
      stage='submit';
      const question=assignment.question;
      const answer={expectedStateVersion:assignment.stateVersion,submissionId:'sub_'+ref,
        items:[{itemId:question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[question.options[0].optionId]}}]};
      const receipt=await call('POST','/assessment/sessions/'+encodeURIComponent(assignment.sessionId)+'/attempts',
        answer,[200,201],'answer-'+ref);
      assert.ok(['FULL','ZERO'].includes(receipt.scoreBucket));
      stats.attempted++;
    }
    stage='settle';
    const settle=()=>call('POST','/learning/'+(repair?'practice/repair':'tasks')+'/'+id+'/complete',assignment.completion,[200],'settle-'+ref);
    const first=await settle();
    if (repair) assert.ok(['PASSED','RETRY_REQUIRED'].includes(first.status));
    else assert.equal(first.status,'COMPLETED');
    const second=await settle();
    assert.equal(second.status,first.status);
    assert.equal(second.scoreBucket,first.scoreBucket);
    stats.completed++;
  }
  stage='readback';
  const after=await call('GET','/learning/today');
  assert.equal(after.completedTodayCount,before.completedTodayCount+stats.completed);
  if (before.dailyBudget) {
    verifyBudget(after);
    assert.equal(after.dailyBudget.usedMinutes,before.dailyBudget.plannedMinutes);
    assert.equal(after.dailyBudget.usedMinutes,after.dailyBudget.plannedMinutes);
    stats.plannedMinutes=before.dailyBudget.plannedMinutes;
  }
  if ((before.dailyBudget && after.completedTodayCount>0) || after.completedTodayCount * 5 >= after.targetMinutes) {
    assert.equal(after.emptyReason,'COMPLETED');
    assert.ok(after.items.every(item=>item.arrangement==='DEFERRED'));
    const postponed=after.items.find(item=>item.practiceTaskId);
    if (postponed) {
      await call('POST','/learning/practice/today/'+encodeURIComponent(postponed.practiceTaskId)+'/open',{},[404]);
      stats.postponedHeld = true;
    }
  }
  const daily=await call('GET','/learning/stats/daily-report');
  const weekly=await call('GET','/learning/stats/weekly-report');
  assert.ok(daily.period?.previewDigest && weekly.period?.previewDigest,'Missing period projection');
  stats.daily = daily.period.availability;
  stats.weekly = weekly.period.availability;
  stats.confirmedToday = after.completedTodayCount;
  if(option==='--share'){
    stage='share';
    if (stats.completed && preview?.period?.previewDigest && preview.period.previewDigest!==daily.period.previewDigest) {
      await call('POST','/learning/reports/DAILY/shares',{},[412],randomUUID(),preview.period.previewDigest);
      stats.staleShareRejected=true;
    }
    await shareAndRevoke(daily.period.previewDigest);
  }
  stage='end';
  await client.finish();
  console.log(JSON.stringify({result:'PASS',...stats}));
} catch {
  console.error(JSON.stringify({result:'FAIL',stage,...stats,status:client.calls.at(-1)?.status,code:client.calls.at(-1)?.code}));
  process.exitCode=1;
} finally { await client.finish(); }
