// Independent L11-05 readback. Only test accounts created by the fixture
// preparer are accepted. Never print owner IDs, questions, answers, or DTOs.
import { join } from 'node:path';
import { existsSync, writeFileSync } from 'node:fs';
import { readRun, runDirectory, digest } from './local-curriculum-fixtures.mjs';
import { checkDocker, containers, docker, readJson } from './windows/local.mjs';
import { localClient } from './local-learner.mjs';
import { practiceUnits } from '../content/local-practice-units.mjs';
import { bindWorkbooks, workbookMode } from './local-workbook-fixtures.mjs';

const [id, ...options] = process.argv.slice(2);
const progress = readJson(join(runDirectory(id), 'verified-days.json'));
const fixtures = readRun(id);
const minutes = existsSync(join(runDirectory(id),'minutes.txt'));
const check = (valid, message) => { if (!valid) throw new Error(message); };
const monthly = options.includes('--monthly');
const withWorkbooks = options.includes('--with-workbooks');
const split = Number(options.find(v => v.startsWith('--split-after='))?.split('=')[1] ?? 0);
check(!options.some(v=>v!=='--monthly' && v!=='--with-workbooks' && !/^--split-after=(?:[1-9]|[1-8]\d)$/.test(v))
  && (!options.length || minutes) && split < progress.length,'invalid budget audit arguments');
workbookMode(runDirectory(id),withWorkbooks,progress,false);
let books;
const secondsPerDay = 86400;
const dateOf = millis => new Date(millis).toISOString().slice(0,10);
const lessonLevels = withWorkbooks ? null : new Map(practiceUnits().flatMap(({content}) =>
  content.gradableQuestions.map(question => [String(question.itemId), content.targetLevel])));

function startingPoint(container, account, first) {
  const sql = "SELECT p.goal_code,p.daily_quota_minutes, i.input_json->>'$.placementBaseline.referenceLevel', "
    + "i.input_json->>'$.placementBaseline.resultKind',p.content_version_id,p.content_epoch "
    + "FROM learning_runtime_plan p JOIN learning_plan_input_snapshot i "
    + "ON i.tenant_id=p.tenant_id AND i.principal_id=p.principal_id AND i.plan_id=p.plan_id "
    + "AND i.content_version_id=p.content_version_id AND i.content_epoch=p.content_epoch "
    + "WHERE p.tenant_id='platform' AND p.status='ACTIVE' AND SHA2(p.principal_id,256)='"
    + account.owner + "' ORDER BY i.pin_version DESC LIMIT 1";
  const [goal, minutes, level, result, version, epoch] = docker('exec', container, 'sh', '-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names learning_service -e "$1"', '--', sql)
    .split('\t');
  check(goal === account.goalCode.toLowerCase() && Number(minutes) === account.dailyQuotaMinutes
    && result === 'ASSESSED' && Number(version) > 0 && Number(epoch) > 0, 'wrong plan pin');
  const firstLevel = books ? books.requireStart(level,goal,first) : lessonLevels.get(first.question);
  if (!books) {
    check(first.skill === (goal === 'foundation' ? 'VOCABULARY' : 'READING'), 'goal mismatch');
    check(firstLevel === (['B2','C1','C2'].includes(level) ? 'B1' : level), 'baseline mismatch');
  }
  return {goal, level, firstLevel, firstSkill:first.skill, placementVersion:Number(version)};
}

function facts(container, account) {
  check(/^[a-f0-9]{64}$/.test(account.owner), 'unknown owner');
  const sql = "SELECT p.question_item_id, p.target_version, p.curriculum_dimension, "
    + "TIMESTAMPDIFF(MICROSECOND, '2000-01-01',p.settled_at), DATE(p.settled_at + INTERVAL 8 HOUR), "
    + "p.curriculum_outcome, r.quality, p.curriculum_item_code, r.verified_algorithm_version, "
    + "r.verified_transition_json->>'$.before.stateVersion', r.verified_transition_json->>'$.after.stateVersion', "
    + "r.verified_transition_json->>'$.after.intervalDays', r.verified_transition_json->>'$.dueAt' "
    + (books ? ",p.content_code,p.content_version_id " : "")
    + "FROM learning_verified_practice p LEFT JOIN b25_learning_review r "
    + "ON r.tenant_id=p.tenant_id AND r.principal_id=p.principal_id AND r.idempotency_key=p.practice_ref "
    + "WHERE p.tenant_id='platform' AND SHA2(p.principal_id,256)='" + account.owner
    + "' AND p.practice_kind='TODAY' AND p.content_code LIKE 'lab.practice.%' AND p.settled_at IS NOT NULL "
    + "ORDER BY p.settled_at,p.practice_ref";
  return docker('exec', container, 'sh', '-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names learning_service -e "$1"', '--', sql)
    .split('\n').map(line => {
      const [question, revision, skill, micros, date, outcome, score, logical, algorithm, before, after, interval, dueAt,
        code,version] = line.trim().split('\t');
      if (books) {
        const seed = books.requireSeed(question,code,version);
        check(seed.logical===logical && seed.skill===skill,'unexpected settled seed');
      }
      return {question, revision:Number(revision), skill, micros:Number(micros), date, outcome, score, logical,
        algorithm, before:Number(before), after:Number(after), interval:Number(interval), dueAt};
    });
}

function audit(rows, account) {
  const assigned = new Map();
  const codes = new Set();
  const intervals = [0,1,3,7,15,30,90];
  const counts = {VOCABULARY:0, BASIC_GRAMMAR:0, READING:0};
  const workbookByLevel = {};
  let correct = 0;
  let versioned = 0;
  for (const row of rows) {
    check(/^[1-9]\d{0,14}$/.test(row.question) && Object.hasOwn(counts, row.skill)
      && ['FULL','ZERO'].includes(row.outcome) && Number.isSafeInteger(row.micros), 'invalid owner facts');
    counts[row.skill]++;
    const seed = books?.seeds.get(row.question);
    if (seed?.workbook) workbookByLevel[seed.level] = (workbookByLevel[seed.level] ?? 0)+1;
    const prior = assigned.get(row.question);
    if (!prior) {
      check(!codes.has(row.logical) && row.revision === 1, 'repeated new lesson skill');
      codes.add(row.logical);
    } else {
      check(prior.logical === row.logical && row.revision === prior.revision + 1
          && prior.skill === 'VOCABULARY' && row.skill === prior.skill, 'unverified repeated assignment');
      check(row.micros >= prior.next, 'review assigned too early');
    }
    const full = row.outcome === 'FULL';
    if (full) correct++;
    check(row.skill === 'VOCABULARY' ? row.score === (full ? '3' : '0') : row.score === 'NULL', 'SRS grade mismatch');
    const repetitions = full ? (prior?.repetitions ?? 0) + 1 : 0;
    const factor = Math.min(250, Math.max(130, (prior?.factor ?? 250) + (full ? 10 : -32)));
    const interval = full ? intervals[repetitions] ?? Math.min(365,Math.round(prior.interval * factor / 100)) : 1;
    const next = row.micros + interval * secondsPerDay * 1e6;
    if (row.skill === 'VOCABULARY' && (minutes || account.dailyQuotaMinutes >= 30 || row.algorithm !== 'NULL')) {
      check(row.algorithm === 'SM2_Q03_V1' && row.before === row.revision && row.after === row.revision + 1
        && row.interval === interval && Date.parse(row.dueAt) === Date.UTC(2000,0,1) + Math.floor(next / 1000),
      'versioned review transition mismatch');
      versioned++;
    }
    assigned.set(row.question, {...row, repetitions, factor, interval, next});
  }
  for (const [index, day] of progress.entries()) {
    check(day.day === index + 1 && day.date === dateOf(Date.parse(progress[0].date) + index * secondsPerDay * 1000),
      'nonconsecutive day');
    const posted = day.profiles[fixtures.indexOf(account)];
    const expected = minutes ? posted.total : account.dailyQuotaMinutes / 5;
    check(expected>0 && rows.filter(row => row.date === day.date).length === expected, 'wrong daily allocation');
    if (minutes) check(posted.budget.estimated<=posted.budget.cap && posted.budget.estimated>0,'invalid daily minutes');
  }
  if (minutes && progress.length>=7) check(progress.some(d=>{
    const lanes=d.profiles[fixtures.indexOf(account)].budget.byLane;
    return lanes.REVIEW_REPAIR>0 && lanes.GOAL_NEW>0;
  }), 'no mixed review and goal day');
  return { tasks:rows.length, fresh:codes.size, verifiedRepeats:rows.length-codes.size, correct, counts, versioned,
    ...(books ? {workbookByLevel} : {}) };
}

function allocationPeriods(account) {
  const index = fixtures.indexOf(account);
  const ranges = split ? [progress.slice(0,split),progress.slice(split)] : [progress];
  return ranges.map(days=>{
    const entries = days.map(day=>day.profiles[index]);
    const sum = select => entries.reduce((total,item)=>total+select(item),0);
    const budget = {
      fromDay:days[0].day,toDay:days.at(-1).day,dates:[days[0].date,days.at(-1).date],
      tasks:sum(p=>p.total),fresh:sum(p=>p.fresh),reviews:sum(p=>p.reviews),
      targetMinutes:days.length*account.dailyQuotaMinutes,plannedMinutes:sum(p=>p.budget.estimated),
      reviewMinutes:sum(p=>p.budget.byLane.REVIEW_REPAIR),goalMinutes:sum(p=>p.budget.byLane.GOAL_NEW),
      rotationMinutes:sum(p=>p.budget.byLane.SKILL_ROTATION),
      catchUpDays:sum(p=>Number(p.budget.mode==='CATCH_UP')),
      mixedDays:sum(p=>Number(p.budget.byLane.REVIEW_REPAIR>0 && p.budget.byLane.GOAL_NEW>0)),
    };
    check(budget.plannedMinutes===budget.reviewMinutes+budget.goalMinutes+budget.rotationMinutes
      && budget.tasks===budget.fresh+budget.reviews,'allocation summary mismatch');
    return budget;
  });
}

// The minute-budget journey intentionally never presses the separate study
// timer. The database and every month must show no credited time from estimates.
async function months(client, container, account, rows) {
  check(/^[a-f0-9]{64}$/.test(account.owner),'invalid timer owner');
  const sql = "SELECT COUNT(*) FROM learning_practice_signal WHERE tenant_id='platform' "
    + "AND SHA2(principal_id,256)='" + account.owner + "'";
  check(docker('exec',container,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names learning_service -e "$1"', '--', sql)
    .trim()==='0','unexpected timer signal');
  const summaries = [];
  const tomorrow = dateOf(Date.parse(progress.at(-1).date)+86400000);
  for (const month of new Set(progress.map(day=>day.date.slice(0,7)))) {
    const start=month+'-01';
    const after=new Date(start);
    after.setUTCMonth(after.getUTCMonth()+1);
    const end=[dateOf(after),tomorrow].sort()[0];
    const {learning,days,creditedSeconds}=await client.call('GET','/learning/stats/study-time?date='+start+'&include=learning');
    check(learning?.availability==='READY' && learning.periodStart===start && learning.periodEndExclusive===end,
      'monthly window mismatch');
    check(creditedSeconds===0 && Array.isArray(days) && days.length===(Date.parse(end)-Date.parse(start))/86400000
      && days.every((day,i)=>day.date===dateOf(Date.parse(start)+i*86400000) && day.creditedSeconds===0),
      'monthly timer mismatch');
    const selected=rows.filter(row=>row.date>=start && row.date<end);
    const fresh=selected.filter(row=>row.revision===1).length;
    const correct=selected.filter(row=>row.outcome==='FULL').length;
    check(selected.length>0 && learning.newItems===fresh && learning.reviewItems===selected.length-fresh
      && learning.accuracy===Math.round(correct*100/selected.length),'monthly facts mismatch');
    summaries.push({month,through:days.at(-1).date,tasks:selected.length,fresh,correct,creditedSeconds});
  }
  check(summaries.reduce((n,m)=>n+m.tasks,0)===rows.length,'monthly reconciliation incomplete');
  return summaries;
}

async function reports(account, rows, container) {
  const client = localClient();
  try {
    await client.start(account.name);
    const {principalId} = await client.call('GET','/iam/principal/me');
    check(digest(principalId) === account.owner, 'unexpected report owner');
    const daily = await client.call('GET','/learning/stats/daily-report');
    const weekly = await client.call('GET','/learning/stats/weekly-report');
    check(daily.periodStart === progress.at(-1).date && weekly.periodStart <= daily.periodStart
      && weekly.periodEndExclusive > daily.periodStart, 'wrong reporting window');
    for (const report of [daily, weekly]) {
      const selected = rows.filter(row => row.date >= report.periodStart && row.date < report.periodEndExclusive);
      const fresh = selected.filter(row => row.revision === 1).length;
      const correct = selected.filter(row => row.outcome === 'FULL').length;
      check(report.period?.availability === 'READY' && report.period.newItems === fresh
        && report.period.reviewItems === selected.length - fresh
        && report.period.accuracy === Math.round(correct * 100 / selected.length), 'report facts mismatch');
    }
    return {daily:daily.period.availability, weekly:weekly.period.availability,
      ...(monthly?{monthly:await months(client,container,account,rows)}:{}),
      ...(minutes?{allocation:allocationPeriods(account)}:{})};
  } finally {
    await client.finish();
  }
}

try {
  check(progress.length > 0 && progress.length <= 90, 'missing browser evidence');
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  check(mysql?.healthy, 'local database unavailable');
  if (withWorkbooks) books = await bindWorkbooks(mysql.id,runDirectory(id),progress);
  const outcomes = [];
  for (const account of fixtures) {
    const rows = facts(mysql.id, account);
    const expected = minutes ? progress.reduce((sum,d)=>sum+d.profiles[fixtures.indexOf(account)].total,0)
      : progress.length * account.dailyQuotaMinutes / 5;
    check(rows.length === expected, 'run not at a day boundary');
    outcomes.push({quota:account.dailyQuotaMinutes, ...startingPoint(mysql.id, account, rows[0]),
      ...audit(rows,account), ...await reports(account, rows, mysql.id)});
  }
  books?.verify();
  const evidence = {result:'PASS',days:progress.length,outcomes,...(books ? {catalog:books.summary} : {})};
  writeFileSync(join(runDirectory(id),'audit-' + progress.length + '-' + Date.now() + '.json'),
    JSON.stringify(evidence,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(evidence));
} catch (error) {
  console.error(JSON.stringify({result:'FAIL', error: /^[a-zA-Z0-9 /-]{1,96}$/.test(error.message) ? error.message : error.name}));
  process.exitCode = 1;
}
