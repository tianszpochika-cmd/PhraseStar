// L12-02. Real loopback IAM, Content, Assessment and Learning. The run
// directory is separate from the two continuous learning-clock fixtures.
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { localClient } from './local-learner.mjs';
import { readRun, digest, runDirectory } from './local-curriculum-fixtures.mjs';
import { practiceUnits } from '../content/local-practice-units.mjs';
import { checkDocker, containers, docker, run } from './windows/local.mjs';

const [id, mode] = process.argv.slice(2);
const reminders = mode === '--until-first-due' || mode === '--until-second-due';
if (mode && !reminders) throw new Error('Unknown repair option');
const directory = runDirectory(id);
const clock = join(directory,'day.txt');
const marker = join(directory,'repair-only.txt');
if (reminders && !existsSync(join(directory,'transport.txt'))) throw new Error('Provision a fresh reminder run first');
if (!lstatSync(marker).isFile() || readFileSync(marker,'utf8').trim() !== 'D0,D1,D7'
    || existsSync(join(directory,'extended.txt')) || existsSync(join(directory,'verified-days.json'))) {
  throw new Error('Expected isolated repair run');
}
const questions = new Map(practiceUnits().flatMap(unit => unit.content.gradableQuestions.map(q => [String(q.itemId),q])));
const actors = readRun(id).map((account,i) => ({...account, client:localClient(), index:i, days:i ? [1,2,3,4,5,6,7] : [1,3,5]}));
const observations = [];
const check = (ok, message) => { if (!ok) throw new Error(message); };
const localDay = timestamp => new Date(Date.parse(timestamp) + 8 * 3600000).toISOString().slice(0,10);
const advance = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0,10);
const weekday = date => new Date(date).getUTCDay() || 7;
const baseDate = localDay(new Date().toISOString());
let phase = 'starting', offset = Number(readFileSync(clock,'utf8').trim());
check(Number.isInteger(offset) && offset >= 0 && offset <= 89,'invalid clock');

function advanceClock(nextDate) {
  const days = (Date.parse(nextDate) - Date.parse(baseDate)) / 86400000;
  check(Number.isInteger(days) && days > offset && days <= 89, 'clock must move forward');
  const stat = lstatSync(clock);
  check(stat.isFile() && stat.nlink === 1, 'invalid clock file');
  const tmp = clock + '.step-' + process.pid;
  writeFileSync(tmp, String(days) + '\n', {flag:'wx',mode:0o600});
  renameSync(tmp, clock);
  offset = days;
}

async function prepare(actor) {
  phase = 'calendar';
  const {client, name, owner, days} = actor;
  await client.start(name);
  const {principalId} = await client.call('GET','/iam/principal/me');
  check(digest(principalId) === owner,'unexpected owner');
  if (reminders) {
    const preferences = await client.call('GET','/notifications/preferences');
    check(Array.isArray(preferences),'invalid notification preference list');
    if (!preferences.some(item => item.category === 'REVIEW' && item.channel === 'IN_APP')) {
      await client.call('PUT','/notifications/preferences/REVIEW/IN_APP',{
        category:'REVIEW',enabled:true,locale:'zh-CN',consentVersion:1,expectedVersion:0,frequencyPolicy:'IMMEDIATE',
        dndWindow:{startLocalTime:'00:00',endLocalTime:'00:00'},
      },[200,201]);
    }
  }
  const plan = await client.call('GET','/learning/plans/current');
  if (!plan.planId) {
    check(offset === 0,'missing initial plan');
    const preferences = await client.call('GET','/learner/preferences');
    await client.call('PATCH','/learner/preferences',{expectedStateVersion:preferences.stateVersion,
      highContrast:preferences.highContrast,themeMode:preferences.themeMode,motionMode:preferences.motionMode,
      uiLocale:preferences.uiLocale,contentLocale:preferences.contentLocale,
      timezone:'Asia/Shanghai',weeklyStudyDays:days},[200]);
    const updated = await client.call('GET','/learner/preferences');
    check(updated.weeklyStudyDays.join() === days.join() && updated.timezone === 'Asia/Shanghai','calendar mismatch');
    await client.finish();
    phase = 'placement';
    const result = JSON.parse(run(process.execPath, ['scripts/dev/local-first-day.mjs', name,
      String(actor.dailyQuotaMinutes)], {timeout:180000}));
    check(result.result === 'PASS','placement failed');
    await client.start(name);
  }
}

async function question(actor, kind, target, pass) {
  const {call} = actor.client;
  const base = '/learning/practice/' + kind + '/' + target;
  const assignment = await call('POST', base + '/open', {});
  const resumed = await call('POST', base + '/open', {});
  check(assignment.sessionId === resumed.sessionId
    && assignment.completion.completionFactRef === resumed.completion.completionFactRef,'assignment not recovered');
  const {question, completion, sessionId} = assignment;
  const fixture = questions.get(String(question.itemId));
  check(fixture && fixture.stem === question.stem,'missing synthetic fixture');
  const ref = completion.completionFactRef;
  const option = question.options.find(item => (item.optionId === fixture.answerRule.correctOption) === pass);
  check(option,'missing option');
  if (!assignment.assessed) {
    const grade = await call('POST','/assessment/sessions/' + sessionId + '/attempts',{
      expectedStateVersion:assignment.stateVersion, submissionId:'sub_' + ref,
      items:[{itemId:question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[option.optionId]}}],
    },[200,201],'answer-' + ref);
    check(grade.scoreBucket === (pass ? 'FULL':'ZERO'),'unexpected grade');
  }
  const close = kind === 'today' ? '/learning/tasks/' + target + '/complete' : base + '/complete';
  if (kind === 'repair') {
    await call('POST',close,{...completion, status:'PASSED'},[409],randomUUID());
    const other = actors[1-actor.index];
    await other.client.call('POST',close,completion,[404],randomUUID());
  }
  const settle = () => call('POST',close,completion,[200],'settle-' + ref);
  const receipt = await settle();
  const replay = await settle();
  check(receipt.replayed === false && replay.replayed === true && receipt.completedAt === replay.completedAt,
    'repair settlement not idempotent');
  return {assignment,receipt};
}

function checkDue(receipt, days) {
  const progress = receipt.repairProgress;
  const delta = progress.verificationStage === 'D1' ? 1 : 7;
  const source = localDay(receipt.completedAt);
  const nominal = advance(source, delta);
  let expected = nominal;
  while (!days.includes(weekday(expected))) expected = advance(expected,1);
  check(progress.timezoneId === 'Asia/Shanghai' && progress.weeklyStudyDays.join() === days.join()
    && progress.nominalDueLocalDate === nominal && progress.scheduledDueLocalDate === expected
    && Date.parse(progress.dueAt) - Date.parse(receipt.completedAt) === Date.parse(expected) - Date.parse(source),
    'verification calendar mismatch');
}

async function book(actor) {
  const list = await actor.client.call('GET','/mastery/mistakes?includeRepairAvailability=true');
  check(Array.isArray(list.items) && list.items.length <= 1, 'variant duplicated the original mistake');
  return list.items[0];
}

async function step(actor) {
  const {call} = actor.client;
  phase = 'queue';
  const today = () => call('GET','/learning/today');
  let queue = await today();
  check(calendarMatches(queue),'clock mismatch');
  let row = await book(actor);
  if (!row) {
    phase = 'new mistake';
    check(offset === 0,'unexpected empty book');
    const item = queue.items.find(i => i.arrangement === 'DUE' && i.practiceTaskId);
    check(item,'no original question');
    await question(actor,'today',item.practiceTaskId,false);
    row = await book(actor);
    check(row && String(row.itemId) === item.itemId && row.variantStatus === 'AVAILABLE','mistake source not projected');
    queue = await today();
  }
  const target = String(row.mistakeId);
  const path = '/learning/practice/repair/' + target;
  const progress = row.repairProgress;
  if (progress?.workflowState === 'MASTERED') {
    check(row.mistakeStatus === 'MASTERED', 'mastery not reflected');
    await call('POST',path + '/open',{},[409]);
    return null;
  }
  const stage = progress?.verificationStage ?? 'IMMEDIATE_REPAIR';
  if (stage !== 'IMMEDIATE_REPAIR') {
    const scheduled = progress.scheduledDueLocalDate;
    // One late pass deliberately shifts D7 onto the next configured study day.
    const date = actor.index === 0 && stage === 'D1' ? advance(scheduled,1) : scheduled;
    if (!progress.isDue) {
      phase = 'early denial';
      await call('POST',path + '/open',{},[409]);
      return date;
    }
    if (localDay(queue.generatedAt) < date) return date;
    const matching = queue.items.filter(item => item.itemId === String(row.itemId));
    check(matching.length === 1 && matching[0].practiceKind === 'repair'
      && matching[0].practiceTargetId === target && matching[0].arrangement === 'DUE'
      && matching[0].repairProgress.verificationStage === stage, 'verification not uniquely assigned');
  }
  phase = 'verify ' + stage;
  const pass = !(actor.index === 1 && stage === 'D1' && progress.stateVersion === 2);
  const {assignment,receipt} = await question(actor,'repair',target,pass);
  check(String(assignment.question.itemId) !== String(row.itemId)
    && assignment.repairProgress.verificationStage === stage, 'invalid variant');
  const expected = !pass ? 'REOPENED' : {IMMEDIATE_REPAIR:'DELAY_VERIFY_D1',D1:'DELAY_VERIFY_D7',D7:'MASTERED'}[stage];
  check(receipt.status === (pass ? 'PASSED':'RETRY_REQUIRED')
    && receipt.repairProgress.workflowState === expected, 'invalid verified transition');
  if (expected.startsWith('DELAY_')) {
    checkDue(receipt,actor.days);
    await call('POST',path + '/open',{},[409]);
  }
  const again = await book(actor);
  check(again?.mistakeId === row.mistakeId && again.mistakeStatus === expected, 'book transition missing');
  if (stage !== 'IMMEDIATE_REPAIR') {
    const next = await today();
    check(next.completedTodayCount === queue.completedTodayCount + 1
      && !next.items.some(item => item.itemId === String(row.itemId)), 'verification budget mismatch');
  }
  observations.push({actor:actor.index,day:offset,stage,expected,
    nominal:receipt.repairProgress.nominalDueLocalDate,scheduled:receipt.repairProgress.scheduledDueLocalDate});
  console.log(JSON.stringify(observations.at(-1)));
  return step(actor);
}

function calendarMatches(queue) {
  return queue.planId && localDay(queue.generatedAt) === advance(baseDate,offset);
}

function verifyDatabase(container, actor) {
  const condition = "tenant_id='platform' AND SHA2(principal_id,256)='" + actor.owner + "' AND practice_kind='REPAIR'";
  const sql = "SELECT COUNT(*), COUNT(DISTINCT attempt_id),COUNT(DISTINCT target_id),COUNT(DISTINCT question_item_id), "
    + "SUM(repair_outcome_json->>'$.progress.state'='REOPENED'),SUM(repair_outcome_json->>'$.progress.state'='MASTERED'),"
    + "SUM(repair_context_json->>'$.sourceQuestionId'<>question_item_id AND repair_context_json->>'$.variantSelectionRuleVersion'='P1_VARIANT_V1' "
    + "AND CHAR_LENGTH(repair_context_json->>'$.variantCatalogDigest')=64 AND repair_context_json->>'$.relationship'='LEGAL_VARIANT') "
    + "FROM learning_verified_practice WHERE " + condition;
  const [rounds,attempts,targets,variants,reopened,mastered,pinned] = docker('exec',container,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names learning_service -e "$1"', '--', sql)
    .split('\t').map(Number);
  check(rounds === (actor.index === 1 ? 5 : 3) && rounds === attempts && targets === 1
    && variants >= 2 && reopened === actor.index && mastered === 1 && pinned === rounds,'repair database facts mismatch');
  return {rounds,attempts,targets,variants,reopened,mastered,pinned};
}

try {
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  check(mysql?.healthy,'local database unavailable');
  for (const actor of actors) await prepare(actor);
  if (mode === '--until-second-due') {
    const pending = await book(actors[0]);
    check(pending?.repairProgress?.verificationStage === 'D1','missing second reminder');
    const date = pending.repairProgress.scheduledDueLocalDate;
    if (advance(baseDate,offset) < date) advanceClock(date);
  }
  for (let i = 0; i < 16 && (!reminders || offset === 0); i++) {
    const dates = [];
    for (const actor of actors) {
      const next = await step(actor);
      if (next) dates.push(next);
    }
    if (!dates.length) break;
    advanceClock(dates.sort()[0]);
  }
  phase = 'database';
  const summary = reminders ? [] : actors.map(actor => verifyDatabase(mysql.id, actor));
  if (reminders) {
    for (const actor of actors) {
      const queue = await actor.client.call('GET','/learning/today');
      const checks = queue.items.filter(item => item.practiceKind === 'repair' && item.arrangement === 'DUE');
      const consent = await actor.client.call('GET','/notifications/local-review/consent');
      check(calendarMatches(queue) && consent.available, 'reminder clock mismatch');
      summary.push({actor:actor.index,due:checks.length,granted:consent.granted});
    }
    check(summary.some(row => row.due > 0),'missing due check');
  }
  writeFileSync(join(directory,'repair-evidence-' + Date.now() + '.json'),
    JSON.stringify({observations,summary},null,2), {flag:'wx',mode:0o600});
  console.log(JSON.stringify({result:'PASS',offset,summary}));
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',phase,offset,
    error:/^[A-Za-z0-9 /:.:-]{1,110}$/.test(error.message) ? error.message : error.name}));
  process.exitCode = 1;
} finally {
  for (const actor of actors) await actor.client.finish().catch(() => {});
}
