// Resumable acceptance with a named synthetic learner, real owners and real IAM cookies.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { localClient } from './local-learner.mjs';

const [name = 'learner', minutes = '15'] = process.argv.slice(2);
assert.match(name, /^[a-z][a-z0-9-]{0,23}$/);
assert.ok(['5','15','30','45'].includes(minutes));
const client = localClient();
const { call } = client;
const placement = '/assessment/placement/sessions';
const results = { fixture: name, minutes: Number(minutes), answered: 0 };
let stage = 'session';
try {
  await client.start(name);
  await client.qualify();
  stage = 'target';
  let target = await call('GET', '/learner/targets', undefined, [200,404]);
  if (client.calls.at(-1).status === 404) {
    await call('PUT', '/learner/targets', { expectedStateVersion: 0, goalCode: 'ZERO_BASIS', targetLevel: 'A1',
      dailyQuotaMinutes: Number(minutes), status: 'ACTIVE' }, [200,201]);
    target = await call('GET', '/learner/targets');
  }
  assert.ok(target.dailyQuotaMinutes === Number(minutes), 'Existing target differs, use a different fixture');
  stage = 'open';
  let currentSession = await call('GET', placement + '/latest', undefined, [200,404]);
  if (client.calls.at(-1).status === 404) {
    currentSession = await call('POST', placement, {}, [201,200]);
  }
  const sessionId = currentSession?.sessionId;
  assert.ok(typeof sessionId === 'string' && sessionId.startsWith('asess_'), 'No concrete placement session');
  const route = placement + '/' + encodeURIComponent(sessionId);
  let session = await call('GET', route);
  const count = session.manifest.totalItemCount;
  assert.equal(count, 10);
  let reportId;
  for (let step = 0; step < count && session.status !== 'COMPLETED'; ++step) {
    stage = 'answer';
    const { itemId, options } = session.currentItem;
    const itemSequence = session.nextSequence;
    const candidateResponse = { responseType:'CHOICE', selectedOptionIds:[options[(itemSequence-1)%options.length].optionId] };
    const responseDigest = createHash('sha256').update(JSON.stringify([sessionId,itemId,itemSequence,candidateResponse])).digest('hex');
    const answer = { expectedStateVersion:session.stateVersion, itemId, itemSequence, candidateResponse, responseDigest, timeSpentSec:4 };
    const key = randomUUID();
    const post = () => call('POST',route + '/responses',answer,[200],key);
    const receipt = await post();
    assert.equal(receipt.acceptedSequence, itemSequence);
    assert.ok(!Object.hasOwn(receipt,'outcome') && !Object.hasOwn(receipt,'correctAnswer'), 'Premature feedback');
    if (step === 0) {
      const replay = await post();
      assert.equal(replay.stateVersion, receipt.stateVersion);
      results.firstReplay = true;
    }
    reportId = receipt.report?.reportId;
    session = await call('GET',route);
    assert.equal(session.acceptedSequence,itemSequence);
    ++results.answered;
  }
  stage = 'review';
  assert.equal(session.status,'COMPLETED');
  reportId ??= session.report?.reportId ?? session.completedResult?.reportId ?? session.finalResult?.reportId;
  assert.ok(reportId, 'Finished session lacks report reference');
  const report = await call('GET','/assessment/placement/reports/' + encodeURIComponent(reportId) + '?include=review');
  assert.ok(report.reportId === reportId);
  results.reviewed = Array.isArray(report.review) ? report.review.length : report.review?.items?.length;
  assert.equal(results.reviewed,count);
  stage = 'plan';
  const key = randomUUID();
  const ensure = () => call('POST','/learning/plans:ensure',{placementReportId:reportId},[200,201],key);
  const plan = await ensure();
  const replay = await ensure();
  assert.ok(plan.planId && plan.planId === replay.planId, 'Plan replay failed');
  const current = await call('GET','/learning/plans/current');
  const today = await call('GET','/learning/today');
  assert.ok(current.planId === plan.planId && today.planId === plan.planId);
  assert.equal(current.targetMinutes, Number(minutes));
  if (today.dailyBudget || current.dailyBudget) {
    assert.deepEqual(current.dailyBudget,today.dailyBudget,'Current plan budget and today disagree');
    const activity = t => [t.itemId,t.candidateId,t.arrangement,t.estimatedMinutes,t.budgetLane,t.primaryReasonCode];
    assert.deepEqual(current.tasks.map(activity),today.items.map(activity),'Current plan and today tasks differ');
  }
  results.tasks = (today.tasks ?? today.items)?.length;
  assert.ok(results.tasks > 0, 'No daily tasks');
  stage = 'sign-out';
  await client.finish();
  console.log(JSON.stringify({ result:'PASS', ...results }));
} catch (error) {
  console.error(JSON.stringify({ result:'FAIL', stage, ...results, error:error.message, last:client.calls.at(-1) }));
  process.exitCode=1;
} finally {
  await client.finish();
}
