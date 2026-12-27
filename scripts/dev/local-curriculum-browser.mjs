// L11-05. Use the actual Web and H5 controls. Only the two synthetic owners
// prepared by local-curriculum-fixtures are allowed. No browser storage export.
import { chromium } from 'playwright';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { localClient } from './local-learner.mjs';
import { existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { localBrowserContext, loginUrl } from './local-browser-policy.mjs';
import { gatewayOrigin, learnerOrigin, localCertificate } from './local-iam.mjs';
import { credentials, digest, readRun, runDirectory } from './local-curriculum-fixtures.mjs';
import { checkDocker, containers, docker, readJson, root, run } from './windows/local.mjs';
import { practiceUnits } from '../content/local-practice-units.mjs';
import { bindWorkbooks, workbookMode } from './local-workbook-fixtures.mjs';
import { verifyBudget, verifiedAssignment } from './local-minute-budget.mjs';

const [id, mode = '1', ...options] = process.argv.slice(2);
const readRepairs = mode === '--read-repairs';
const reminders = mode === '--reminders' || mode === '--second-reminder';
const special = readRepairs || reminders;
const boundary = options.includes('--read-boundary');
const probeWords = options.includes('--probe-vocabulary');
const withWorkbooks = options.includes('--with-workbooks');
const lastDay = special ? '1' : mode;
if (!/^(?:[1-9]|[1-8][0-9]|90)$/.test(lastDay) || options.some(v => !['--place','--parallel-fixtures','--minute-budget','--read-boundary','--probe-vocabulary','--with-workbooks'].includes(v))
    || withWorkbooks && (special || !options.includes('--minute-budget'))
    || (boundary || probeWords) && (special || options.includes('--place') || options.includes('--parallel-fixtures'))
    || probeWords && (boundary || !options.includes('--minute-budget'))) throw new Error('Invalid arguments');
const directory = runDirectory(id);
const minuteMode = options.includes('--minute-budget');
if (minuteMode !== existsSync(join(directory,'minutes.txt'))
    || minuteMode && readFileSync(join(directory,'minutes.txt'),'utf8').trim() !== 'P1_DAILY_PLAN_V1') {
  throw new Error('Minute and legacy runs must use separate fixtures');
}
if (special !== existsSync(join(directory, 'repair-only.txt')) || special && options.length
    || reminders !== existsSync(join(directory, 'transport.txt'))) {
  throw new Error('Repair run is isolated from course runs');
}
const accounts = readRun(id);
const clockFile = join(directory, 'day.txt');
const progressFile = join(directory, 'verified-days.json');
const pauseFile = join(directory, 'pause-after-day.txt');
const progress = existsSync(progressFile) ? readJson(progressFile) : [];
const clock = Number(readFileSync(clockFile, 'utf8').trim());
const initial = options.includes('--place') && clock === 0 && !existsSync(progressFile);
workbookMode(directory,withWorkbooks,progress,initial);
let books;
const checks = new Set([1, 14, 15, 30, 90]);
if (minuteMode) { checks.add(2); checks.add(7); checks.add(8); checks.add(60); }
if (probeWords) checks.add(16);
const screenshots = mkdtempSync(join(tmpdir(), 'curriculum-browser-'));
const { host, services } = readJson(join(root, 'config/local-ports.json'));
const origins = { web: learnerOrigin, h5: 'http://' + host + ':' + services['mobile-h5-dev'].port };
const sessions = new Map();
const counters = { errors: 0, warnings: 0, blocked: 0, failedAssets: 0, throttles: 0,
  challenges: 0, challengeMessages: 0, refreshedReplays: 0 };
const diagnostics = [];
// Store timings by operation, never a URL, body, credential or question.
const timings = new Map();
const perQuota = new Map();
const startedFrom = progress.length;
function observeResponse(response, app, quota) {
  const path = new URL(response.url()).pathname;
  const family = path.endsWith('/practice') ? 'practice' : path.endsWith('/open') ? 'open'
    : path.endsWith('/attempts') ? 'attempt' : path.endsWith('/complete') ? 'settle'
    : path.endsWith('/learning/today') ? 'today' : path.endsWith('/learning/plans/current') ? 'plan'
    : path.includes('/notifications/') ? 'notifications' : 'other';
  const key = app + '.' + family;
  const series = timings.get(key) ?? {latencies:[],status:{}};
  const latency = Math.round(response.request().timing().responseStart);
  if (latency>=0) series.latencies.push(latency);
  const code = response.status();
  series.status[code]=(series.status[code] ?? 0)+1;
  timings.set(key,series);
  // Only synthetic quotas and rounded aggregate timings. Keep complete days,
  // failed responses, and interrupted tails independently auditable.
  if (special || !['today','plan','open','attempt','settle'].includes(family)) return;
  const bucket = [current,quota,app,family].join('.');
  const samples = perQuota.get(bucket) ?? {day:current,quota,app,family,status:{},successMs:{}};
  samples.status[code] = (samples.status[code] ?? 0) + 1;
  if (response.ok() && latency >= 0) {
    samples.successMs[latency] = (samples.successMs[latency] ?? 0) + 1;
  }
  perQuota.set(bucket,samples);
}
function timingReport() {
  const metrics = {};
  for (const [name,series] of timings) {
    const sorted = series.latencies.toSorted((a,b)=>a-b);
    const q = p => sorted[Math.ceil(p*sorted.length)-1] ?? null;
    metrics[name] = {status:series.status,measured:sorted.length,p50:q(.5),p95:q(.95),max:q(1)};
  }
  return metrics;
}
const emptyPrivacy = new Set();
const privacyResponses = new Set();
const privacyConsole = new Set();
function diagnostic(app, kind, url, status) {
  if (diagnostics.length >= 15) return;
  const path = (URL.canParse(url) ? new URL(url).pathname : '').replace(/\/[A-Za-z0-9_.-]{20,}/g, '/:id');
  diagnostics.push({app, phase, kind, status, path: /^\/[a-zA-Z0-9_.:/-]*$/.test(path) ? path : ''});
}
let phase = 'setup', browser, database, current = boundary ? progress.length : progress.length + 1;
let resumeAt = 0, nextActionAt = 0;
const check = (valid, code) => { if (!valid) throw new Error(code); };
const apiURL = path => gatewayOrigin + '/api/v1' + path;
const requestPath = '/learning/today';
// The app owns a single 401 refresh/replay. Await the terminal response and
// require a verified refresh and a successful replay for every challenge.
const isResponse = (path, method = 'GET') => response => response.url() === apiURL(path)
  && response.request().method() === method && response.status() !== 401;
const active = day => day.items.filter(i => i.arrangement === 'DUE');
// Expected outcomes come from the independent synthetic fixture, never a live
// rule endpoint. Do not print option IDs, questions, or fixture credentials.
const fixtureQuestions = withWorkbooks ? null : new Map(practiceUnits().flatMap(unit => unit.content.gradableQuestions
  .map(question => [String(question.itemId), question])));

function verifySeeds(day) {
  if (!books) return;
  for (const item of day.items) {
    const ref = item.practiceRef;
    const seed = books.requireSeed(item.itemId,ref?.contentCode,ref?.contentVersionId);
    const task = {VOCABULARY:'VOCABULARY_REVIEW',BASIC_GRAMMAR:'GRAMMAR_PRACTICE',READING:'READING'};
    check(ref.questionItemId===item.itemId && task[seed.skill]===item.taskType
      && item.practiceTaskId==='ltask_due_'+item.itemId,'wrong published skill');
  }
}

function save(file, data) {
  if (existsSync(file)) {
    const s = lstatSync(file);
    check(s.isFile() && s.nlink === 1 && !s.isSymbolicLink(), 'unsafe run file');
  }
  const next = file + '.tmp-' + process.pid;
  writeFileSync(next, data + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(next, file);
}

function calendar(instant) {
  return new Date(Date.parse(instant) + 8 * 3600000).toISOString().slice(0, 10);
}

function databaseFacts(account, date, day) {
  check(/^\d{4}-\d\d-\d\d$/.test(date) && /^[a-f0-9]{64}$/.test(account.owner), 'invalid query scope');
  const sql = "SELECT COUNT(*),COUNT(DISTINCT p.attempt_id),COUNT(DISTINCT p.session_id),"
    + "COUNT(DISTINCT b.interaction_id),SUM(p.target_version=1),"
    + "SUM(p.curriculum_dimension='VOCABULARY'),COUNT(DISTINCT r.review_id),"
    + "SUM(p.curriculum_outcome IN ('FULL','ZERO')),COUNT(DISTINCT p.question_item_id) "
    + "FROM learning_verified_practice p LEFT JOIN b3_learning_interaction b "
    + "ON b.tenant_id=p.tenant_id AND b.principal_id=p.principal_id AND b.idempotency_key=p.practice_ref "
    + "AND b.action_code='VERIFIED_PRACTICE' AND b.status='ACCEPTED' "
    + "LEFT JOIN b25_learning_review r ON r.tenant_id=p.tenant_id AND r.principal_id=p.principal_id "
    + "AND r.idempotency_key=p.practice_ref WHERE p.tenant_id='platform' AND SHA2(p.principal_id,256)='"
    + account.owner + "' AND p.practice_kind='TODAY' AND p.content_code LIKE 'lab.practice.%' "
    + "AND DATE(p.settled_at + INTERVAL 8 HOUR)='" + date + "'";
  const result = docker('exec', database, 'sh', '-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names learning_service -e "$1"', '--', sql);
  const [total, attempts, sessions, interactions, fresh, vocab, reviews, outcomes, unique] = result.split('\t').map(Number);
  const expected = minuteMode ? day.completedTodayCount : account.dailyQuotaMinutes / 5;
  check(expected > 0 && [total, attempts, sessions, interactions, outcomes, unique].every(n => n === expected)
    && vocab === reviews && Number.isInteger(fresh), 'database reconciliation failed');
  return { total, fresh, reviews: total - fresh, vocabularySrs: reviews,
    ...(minuteMode ? { budget:verifiedAssignment(database,account,date,day) } : {}) };
}

async function login(account, app) {
  const origin = origins[app];
  const mobile = app === 'h5';
  const context = await localBrowserContext(browser, origin, { viewport: { width: mobile ? 390 : 1320, height: 860 },
    reducedMotion: 'reduce', hasTouch: mobile }, () => counters.blocked++);
  // Keep the existing read-only login policy for every other request. Add
  // exactly the three writes exercised by the signed-in practice controls.
  if (!special && !boundary) await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'POST' && url.origin === gatewayOrigin && !url.username && !url.password
        && !url.search && !url.hash && /^\/api\/v1\/(?:learning\/practice\/today\/ltask_due_[1-9]\d{0,14}\/open|assessment\/sessions\/asess_[A-Za-z0-9_.:-]+\/attempts|learning\/tasks\/ltask_due_[1-9]\d{0,14}\/complete)$/.test(url.pathname)
        && !/password|identifier/i.test(request.postData() ?? '')) return route.continue();
    return route.fallback();
  });
  if (reminders) await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === gatewayOrigin && !url.username && !url.password && !url.search && !url.hash
        && !/password|identifier/i.test(request.postData() ?? '')
        && (request.method() === 'POST' && url.pathname === '/api/v1/notifications/local-review/refresh'
          || request.method() === 'PUT' && (url.pathname === '/api/v1/notifications/local-review/consent'
            || /^\/api\/v1\/notifications\/messages\/lr-[0-9a-f-]{36}\/read$/.test(url.pathname)))) return route.continue();
    return route.fallback();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const challenged = new Map();
  const sentAt = new WeakMap();
  page.on('request', request => { sentAt.set(request, Date.now()); });
  let refresh = 0;
  page.on('pageerror', error => { counters.errors++; diagnostic(app, error.name); });
  page.on('requestfailed', request => {
    if (!request.url().startsWith(gatewayOrigin + '/api/v1/') || diagnostics.length >= 15) return;
    diagnostic(app, 'request failed', request.url());
    const error = request.failure()?.errorText ?? '';
    const start = sentAt.get(request) ?? request.timing().startTime;
    Object.assign(diagnostics.at(-1), {
      network: /^net::ERR_[A-Z0-9_]{1,64}$/.test(error) ? error : 'unavailable',
      at: new Date().toISOString(), latencyMs: start>0 ? Math.round(Date.now()-start) : null,
    });
  });
  page.on('console', entry => {
    if (entry.type() === 'error') {
      if (/^Failed to load resource: .*401/.test(entry.text()) && entry.location().url.startsWith(gatewayOrigin + '/api/v1/')) {
        counters.challengeMessages++;
      } else if (reminders && mobile && /^Failed to load resource: .*404/.test(entry.text())
          && emptyPrivacy.has(entry.location().url) && !privacyConsole.has(entry.location().url)) {
        privacyConsole.add(entry.location().url);
      } else counters.errors++;
      const family = [['resource',/^Failed to load resource/],['socket',/websocket/i],
        ['hmr',/hot update|hmr|vite/i],['csp',/content security policy/i],['render',/render|TypeError/i],
        ['network',/network|failed to fetch/i],['abort',/aborted/i]].find(([,pattern])=>pattern.test(entry.text()));
      diagnostic(app, family?.[0] ?? 'console', entry.location().url);
    }
    if (entry.type() === 'warning') counters.warnings++;
  });
  page.on('response', response => {
    const key = response.request().method() + ' ' + response.url();
    if (reminders && mobile && response.request().method() === 'GET' && response.status() === 404
        && emptyPrivacy.has(response.url())) privacyResponses.add(response.url());
    if (response.url().startsWith(gatewayOrigin + '/api/v1/')) {
      if (response.request().method() !== 'OPTIONS') observeResponse(response,app,account.dailyQuotaMinutes);
      const headers = response.headers();
      const remaining = Number(headers['x-ratelimit-remaining']);
      const reset = 1000 * Number(headers['x-ratelimit-reset']);
      const limit = Number(headers['x-ratelimit-limit']);
      const reserve = account.dailyQuotaMinutes >= 30 ? Math.min(75, Math.ceil(limit * 0.45)) : Math.min(35, Math.ceil(limit / 4));
      if (remaining < Math.min(12,Math.ceil(limit/5)) && reset > Date.now() && reset < Date.now() + 65000) {
        nextActionAt = Math.max(nextActionAt,reset + 1500);
      }
      if (remaining < reserve && reset > Date.now() && reset < Date.now() + 65000) {
        resumeAt = Math.max(resumeAt, reset + 1500);
      }
    }
    if (response.status() === 401 && response.url().startsWith(gatewayOrigin + '/api/v1/')) {
      challenged.set(key, refresh);
      counters.challenges++;
    }
    if (response.ok() && response.url().endsWith('/auth/token/refresh') && response.request().method() === 'POST') refresh++;
    if (response.ok() && challenged.has(key) && refresh > challenged.get(key)) {
      counters.refreshedReplays++;
      challenged.delete(key);
    }
    if (response.status() >= 400) {
      diagnostic(app, 'response', response.url(), response.status());
      if (diagnostics.length < 15) Object.assign(diagnostics.at(-1), {
        at: new Date().toISOString(), latencyMs:Math.round(response.request().timing().responseStart),
        rateLimitBackendUnavailable: response.headers()['x-ratelimit-backend'] === 'unavailable',
      });
    }
    if (response.status() === 429) counters.throttles++;
    if (response.status() >= 400 && ['image','font','stylesheet','script'].includes(response.request().resourceType())) counters.failedAssets++;
  });
  phase = app + ' login';
  const url = origin + (mobile ? '/#/pages/login/login' : '/login');
  await page.goto(url, { waitUntil:'domcontentloaded' });
  const field = page.locator('input[name=identifier]:visible').first();
  await field.waitFor();
  check(new URL(page.url()).origin === origin, 'unexpected login origin');
  const { identifier, password } = credentials(account.name);
  await field.fill(identifier);
  await page.locator('input[name=password]:visible').first().fill(password);
  const [signed] = await Promise.all([
    page.waitForResponse(r => r.url() === loginUrl && r.request().method() === 'POST'),
    page.locator(mobile ? '.login-submit' : 'button[type=submit]').first().click(),
  ]);
  check(signed.ok(), 'login rejected');
  await page.waitForFunction(() => !location.href.includes('/login'));
  await page.waitForLoadState('networkidle');
  return {page, context, account, app, mobile, origin};
}

async function session(account, app) {
  const key = account.name + '-' + app;
  if (!sessions.has(key)) sessions.set(key, await login(account, app));
  return sessions.get(key);
}

async function result(response) {
  if (!response.ok()) {
    const error = await response.json().catch(() => null);
    const code = error?.error?.code ?? error?.code;
    if (typeof code === 'string' && /^[A-Z][A-Z_0-9]{1,64}$/.test(code)) diagnostics.push({ phase, code });
  }
  check(response.ok(), 'owner HTTP ' + response.status());
  return (await response.json()).data;
}

async function load(device, expected) {
  const {page, mobile, origin, account, app} = device;
  phase = app + ' today';
  const url = origin + (mobile ? '/#/pages/today/today' : '/today');
  const [response] = await Promise.all([
    page.waitForResponse(isResponse(requestPath)),
    page.url() === url ? page.reload({waitUntil:'domcontentloaded'}) : page.goto(url, {waitUntil:'domcontentloaded'}),
  ]);
  const day = await result(response);
  check(day?.planId && digest(day.principalId) === account.owner, 'unexpected owner');
  check(day.targetMinutes === account.dailyQuotaMinutes && day.algorithmVersion === 'SM2_Q03_V1', 'plan mismatch');
  check(day.items.every(i => i.practiceRef?.contentCode?.startsWith('lab.practice.')
    && i.practiceRef.questionItemId === i.itemId && i.practiceTaskId === 'ltask_due_' + i.itemId), 'unexpected practice seed');
  verifySeeds(day);
  if (minuteMode) verifyBudget(day);
  else check(!day.dailyBudget && active(day).length + day.completedTodayCount === day.targetMinutes / 5, 'unexpected allocation');
  check(!expected || calendar(day.generatedAt) === expected, 'clock did not advance');
  await page.locator('[data-completed-today="' + day.completedTodayCount + '"]:visible').first().waitFor();
  if (minuteMode) {
    const summary = page.locator('[data-daily-estimate]:visible').first();
    await summary.waitFor();
    const visible = await summary.innerText();
    check(/预计|预估/.test(visible) && visible.includes(String(day.dailyBudget.plannedMinutes))
      && visible.includes(String(day.dailyBudget.plannedMinutes-day.dailyBudget.usedMinutes)), 'budget summary mismatch');
    if (day.dailyBudget.mode === 'CATCH_UP') await page.locator('[data-catch-up]:visible').first().waitFor();
    for (const item of active(day)) {
      const estimate = page.locator('[data-estimate-item="' + item.itemId + '"]:visible').first();
      await estimate.waitFor();
      check((await estimate.innerText()).includes(String(item.estimatedMinutes)), 'missing per item estimate');
    }
  }
  check(page.url().startsWith(url) && Boolean(await page.title()), 'page identity');
  check((await page.locator('body').innerText()).trim().length > 12, 'blank page');
  check(!await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(), 'framework overlay');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
  for (const item of active(day)) {
    await row(device, item).waitFor();
    const title = mobile ? row(device,item).locator('.today-row-title')
      : page.locator('[data-due-item="' + item.itemId + '"] .task-copy strong:visible').first();
    const label = (await title.innerText()).trim();
    const fresh = { VOCABULARY_REVIEW: '学习新词', GRAMMAR_PRACTICE: '语法练习', READING: '阅读理解' };
    check(label && !label.includes('mobile.') && (item.stage === 'NEW'
      ? label === (fresh[item.taskType] ?? '新学练习') : label === '到期复习'), 'unexpected practice label');
  }
  return day;
}

function row({page, mobile}, item) {
  return page.locator(mobile ? '[data-due-item-id="' + item.itemId + '"]:visible'
    : '[data-due-item="' + item.itemId + '"] [data-start-verified-today]:visible').first();
}

async function open(device, item) {
  phase = device.app + ' open';
  if (minuteMode) await wait(Math.max(250,nextActionAt-Date.now()));
  const {page} = device;
  const [response] = await Promise.all([
    page.waitForResponse(isResponse('/learning/practice/today/' + item.practiceTaskId + '/open','POST')),
    row(device, item).click(),
  ]);
  const opened = await result(response);
  check(opened.targetId === item.practiceTaskId && String(opened.question.itemId) === item.itemId, 'wrong assignment');
  await page.locator('[data-practice-kind="today"][data-practice-status="ready"]:visible').waitFor();
  if (!device.mobile) {
    check(await page.locator('#today-practice').evaluate(panel => {
      const top = panel.getBoundingClientRect().top;
      const nav = document.querySelector('.v2-topbar');
      const bottom = nav && ['fixed','sticky'].includes(getComputedStyle(nav).position)
        ? Math.max(0,nav.getBoundingClientRect().bottom) : 0;
      return panel.contains(document.activeElement) && top >= bottom-1 && top < innerHeight * 0.65;
    }), 'practice focus or scroll failed');
  }
  if (!opened.assessed) {
    check((await page.locator('[data-practice-stem]:visible').innerText()).trim().length > 3, 'missing practice stem');
    check(await page.locator('[data-answer-option]:visible').count() === opened.question.options.length, 'missing options');
  }
  return opened;
}

async function answer(device, item, assignment, previous) {
  const before = previous.completedTodayCount;
  if (minuteMode && nextActionAt > Date.now()) await wait(nextActionAt-Date.now());
  const { page, app, mobile } = device;
  phase = app + ' answer';
  const fixture = books ? books.seeds.get(item.itemId)?.question : fixtureQuestions.get(item.itemId);
  check(fixture && fixture.stem === assignment.question.stem, 'published fixture mismatch');
  // Include intentional errors, then answer correctly on later reviews.
  const expected = (current + before) % 11 !== 0;
  if (!assignment.assessed) {
    const option = assignment.question.options.find(value => (value.optionId === fixture.answerRule.correctOption) === expected);
    check(option && /^[a-z]$/.test(option.optionId), 'unknown option');
    await page.locator('[data-answer-option="' + option.optionId + '"]:visible').click();
  }
  const [settled, updated, attempted] = await Promise.all([
    page.waitForResponse(isResponse('/learning/tasks/' + item.practiceTaskId + '/complete', 'POST')),
    page.waitForResponse(isResponse(requestPath)),
    assignment.assessed ? null : page.waitForResponse(isResponse('/assessment/sessions/' + assignment.sessionId + '/attempts','POST')),
    page.locator('[data-submit-practice]:visible').click(),
  ]);
  if (attempted) check((await result(attempted)).scoreBucket === (expected ? 'FULL' : 'ZERO'), 'unexpected assessment grade');
  const receipt = await result(settled);
  const next = await result(updated);
  verifySeeds(next);
  check(receipt.status === 'COMPLETED' && receipt.taskId === item.practiceTaskId, 'invalid practice receipt');
  check(next.completedTodayCount === before + 1 && !active(next).some(i => i.itemId === item.itemId), 'queue not advanced');
  if (minuteMode) {
    verifyBudget(next);
    check(next.dailyBudget.usedMinutes === previous.dailyBudget.usedMinutes + item.estimatedMinutes,
      'settled estimate charged incorrectly');
    check(next.dailyBudget.plannedMinutes === previous.dailyBudget.plannedMinutes, 'daily estimate changed');
  }
  await page.locator('[data-practice-result="COMPLETED"]:visible').waitFor();
  await page.locator('[data-completed-today="' + next.completedTodayCount + '"]:visible').first().waitFor();
  await page.locator('[data-practice-explanation]:visible').waitFor();
  await page.locator(mobile ? '.verified-practice-close:visible' : '[data-close-practice]:visible').first().click();
  if (!mobile) await page.waitForFunction(() =>
    document.activeElement?.matches('[data-start-verified-today], .v2-today .section-heading button'));
  return next;
}

// At a scheduled dual-device checkpoint, re-open a real pending review from
// Vocabulary. Only the legacy empty batch and one verified open are permitted.
async function vocabularyProbe(device, item, assignment, index) {
  const {page, app, mobile, origin, account} = device;
  phase = app + ' vocabulary resume';
  const url = origin + (mobile ? '/#/pages/b2-vocabulary/b2-vocabulary' : '/vocabulary');
  const path = '/learning/practice/vocabulary/next/open';
  const batchUrl = apiURL('/learning/srs/batches');
  let issued = false, batch = false;
  const permit = route => {
    const r = route.request();
    if (r.method() !== 'POST' || !r.headers()['idempotency-key']) return route.fallback();
    if (!batch && (r.url() === batchUrl || mobile && r.url().startsWith(batchUrl+'?contentLocale=')
        && /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(r.url().slice((batchUrl+'?contentLocale=').length)))) {
      const b = r.postDataJSON();
      if (b && Object.keys(b).sort().join() === 'dailyNewTarget,localDate,maxDailyReview,scheduleType,timezone'
          && b.dailyNewTarget===20 && b.maxDailyReview===50 && b.scheduleType==='DAILY'
          && b.localDate===new Date().toISOString().slice(0,10)
          && ['Asia/Shanghai',Intl.DateTimeFormat().resolvedOptions().timeZone].includes(b.timezone)) {
        batch = true;
        return route.continue();
      }
    }
    if (issued || r.url() !== apiURL(path) || !/^\s*\{\s*\}\s*$/.test(r.postData() ?? '')) return route.fallback();
    issued = true;
    return route.continue();
  };
  await page.route('**/*', permit);
  try {
    if (nextActionAt > Date.now()) await wait(nextActionAt-Date.now());
    // H5 opens automatically on the confirmed read-only recovery projection.
    const [response, projected] = await Promise.all([
      page.waitForResponse(isResponse(path,'POST')),
      page.waitForResponse(r=>r.url().split('?')[0]===batchUrl && r.request().method()==='POST'),
      (async () => {
        await page.goto(url, {waitUntil:'domcontentloaded'});
        if (!mobile) await page.locator('[data-start-graded-vocabulary]:visible').first().click();
      })(),
    ]);
    check(projected.ok(), 'legacy batch request failed');
    const envelope = await projected.json();
    const legacy = envelope?.data ?? envelope;
    check(batch && digest(legacy.principalId)===account.owner && legacy.status==='RECOVERY_REQUIRED'
      && legacy.reasonCode==='UNTRUSTED_REVIEW_EVIDENCE' && legacy.cards.length===0 && legacy.items.length===0,
      'unexpected vocabulary batch');
    counters[app+'ClosedBatches'] = (counters[app+'ClosedBatches'] ?? 0) + 1;
    const opened = await result(response);
    check(issued && opened.targetId === item.itemId && opened.sessionId === assignment.sessionId
      && opened.completion.completionFactRef === assignment.completion.completionFactRef
      && opened.completion.completionFactDigest === assignment.completion.completionFactDigest
      && opened.completion.baseStateVersion === assignment.completion.baseStateVersion
      && String(opened.question.itemId) === item.itemId, 'cross entry assignment mismatch');
    const panel = page.locator('[data-practice-kind="vocabulary"][data-practice-status="ready"]:visible');
    await panel.waitFor();
    check(page.url().startsWith(url) && Boolean(await page.title())
      && !await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count()
      && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'invalid vocabulary view');
    await panel.screenshot({path:join(screenshots,'vocabulary-' + current + '-' + index + '-' + app + '.png'),
      animations:'disabled'});
  } finally {
    await page.unroute('**/*', permit);
  }
  const revision = assignment.completion.baseStateVersion;
  check(/^[a-f0-9]{64}$/.test(account.owner) && /^[1-9]\d{0,14}$/.test(item.itemId)
    && Number.isSafeInteger(revision) && revision > 1, 'invalid review probe scope');
  return settled => {
    const query = "SELECT COUNT(*), COUNT(DISTINCT session_id), SUM(practice_kind='TODAY'), SUM(settled_at IS NOT NULL) "
      + "FROM learning_verified_practice WHERE tenant_id='platform' AND SHA2(principal_id,256)='" + account.owner
      + "' AND curriculum_dimension='VOCABULARY' AND practice_kind IN ('TODAY','VOCABULARY') "
      + "AND question_item_id='" + item.itemId + "' AND target_version=" + revision;
    const result = docker('exec',database,'sh','-ec',
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names learning_service -e "$1"', '--',query);
    check(result.trim() === '1\t1\t1\t' + Number(settled), 'duplicate cross entry assignment');
    if (settled) counters[app + 'VocabularyResumes'] = (counters[app + 'VocabularyResumes'] ?? 0) + 1;
  };
}

async function exercise(account, index, date) {
  const app = (current + index) % 2 ? 'web' : 'h5';
  const device = await session(account, app);
  let day = await load(device, date);
  const observed = calendar(day.generatedAt);
  const checkpoint = checks.has(current);
  let resumed = false;
  if (checkpoint && active(day).length) {
    const second = await session(account, app === 'web' ? 'h5' : 'web');
    const other = await load(second, observed);
    check(day.planId === other.planId && day.planVersion === other.planVersion
      && active(day).map(i => i.itemId).join() === active(other).map(i => i.itemId).join(), 'cross device queue mismatch');
    if (minuteMode) check(day.dailyBudget.plannedMinutes === other.dailyBudget.plannedMinutes
      && active(day).map(i=>i.candidateId).join() === active(other).map(i=>i.candidateId).join(), 'cross device budget mismatch');
    for (const dev of [device, second]) {
      const list = dev.page.locator(dev.mobile ? '.today-card:has([data-due-item-id]):visible' : '.v2-today:visible').first();
      await list.waitFor();
      await dev.page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
      await dev.page.screenshot({path:join(screenshots, 'queue-' + current + '-' + index + '-' + dev.app + '.png'),
        fullPage:true,animations:'disabled'});
      if (minuteMode) {
        const estimate=dev.page.locator('[data-daily-estimate]:visible').first();
        await estimate.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        check(await estimate.evaluate(el=>{
          const box=el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
        }),'daily estimate is covered');
        await estimate.screenshot({path:join(screenshots,'estimate-'+current+'-'+index+'-'+dev.app+'.png'),animations:'disabled'});
      }
    }
    const item = active(day)[0];
    const one = await open(second, item);
    const two = await open(device, item);
    check(one.sessionId === two.sessionId && one.completion.completionFactRef === two.completion.completionFactRef,
      'cross device assignment mismatch');
    resumed = true;
    for (const dev of [device, second]) {
      await dev.page.screenshot({path:join(screenshots,'day-'+current+'-'+index+'-'+dev.app+'.png'),
        animations:'disabled'});
    }
    const probe = probeWords && item.taskType === 'VOCABULARY_REVIEW' && item.stage !== 'NEW'
      ? await vocabularyProbe(second, item, two, index) : null;
    probe?.(false);
    day = await answer(device, item, two, day);
    probe?.(true);
  }
  while (active(day).length) {
    if (minuteMode) check(day.dailyBudget.remainingMinutes > 0, 'minute budget overrun');
    else check(day.completedTodayCount < account.dailyQuotaMinutes / 5, 'budget overrun');
    const item = active(day)[0];
    const assignment = await open(device, item);
    day = await answer(device, item, assignment, day);
  }
  if (minuteMode) check(day.emptyReason === 'COMPLETED' && day.dailyBudget.plannedMinutes === day.dailyBudget.usedMinutes
    && day.completedTodayCount > 0,'minute day incomplete');
  else check(day.emptyReason === 'COMPLETED' && day.completedTodayCount === account.dailyQuotaMinutes / 5, 'daily incomplete');
  if (checkpoint) {
    const other = await load(await session(account, app === 'web' ? 'h5' : 'web'), observed);
    check(!active(other).length && other.completedTodayCount === day.completedTodayCount
      && other.emptyReason === 'COMPLETED', 'other device failed to refresh');
  }
  phase = 'database readback';
  return { app, resumed, date: observed, ...databaseFacts(account, observed, day) };
}

async function verifyReminders() {
  const operator = localClient(), other = localClient();
  const permission = '/notifications/local-review/consent';
  const refresh = '/notifications/local-review/refresh';
  const messages = '/notifications/messages';
  const index = mode === '--second-reminder' ? 0 : 1;
  const account = accounts[index];
  const times = [];
  const elapsed = async response => {
    times.push({status:response.status(),ms:Math.round(response.request().timing().responseStart)});
    return result(response);
  };
  try {
    phase = 'reminder preflight';
    await operator.start(account.name);
    await other.start(accounts[1-index].name);
    const owner = await operator.call('GET','/iam/principal/me');
    check(digest(owner.principalId) === account.owner, 'reminder owner mismatch');
    // Both optional current-record reads require their documented empty
    // response for these fresh fixtures. Verify the UI renders the empty state.
    for (const route of ['/iam/account-deletions/current','/privacy/exports/current']) {
      await operator.call('GET',route,undefined,[404]);
      emptyPrivacy.add(apiURL(route));
    }
    const initial = await operator.call('GET',permission);
    const due = (await operator.call('GET','/learning/today')).items.filter(item => item.practiceKind === 'repair' && item.arrangement === 'DUE');
    check(due.length === 1 && initial.available,'expected one due reminder');
    if (!initial.granted) {
      const denied = await operator.call('POST',refresh,{expectedConsentVersion:initial.version});
      check(denied.status === 'DECLINED' && denied.count === 0, 'unapproved reminder');
    }
    const web = await login(account,'web');
    phase = 'web reminder consent';
    const webSwitch = web.page.locator('[data-reminder-consent]:visible');
    await web.page.goto(web.origin + '/messages');
    await webSwitch.waitFor();
    if (!initial.granted) {
      const [choice,response] = await Promise.all([
        web.page.waitForResponse(isResponse(permission,'PUT')),
        web.page.waitForResponse(isResponse(refresh,'POST'),{timeout:25000}),
        webSwitch.click(),
      ]);
      check((await elapsed(choice)).granted,'grant not stored');
      const refreshed = await elapsed(response);
      check(refreshed.status==='READY' && refreshed.count===1,'due reminder not delivered');
    }
    const state = await operator.call('GET',permission);
    check(state.granted,'grant not visible on second device');
    phase = 'refresh idempotency';
    const key = randomUUID();
    const repeat = () => operator.call('POST',refresh,{expectedConsentVersion:state.version},[200],key);
    check(!(await repeat()).replayed && (await repeat()).replayed,'missing refresh receipt');
    await operator.call('POST',refresh,{expectedConsentVersion:state.version+1},[409],key);
    const rows = (await operator.call('GET',messages)).filter(m => m.messageId?.startsWith('lr-'));
    check(rows.length === 1,'duplicate or missing local messages');
    const item = rows[0];
    await other.call('PUT',messages + '/' + item.messageId + '/read',{},[404]);
    await web.page.locator('[data-review-message]').first().waitFor();
    await web.page.locator('[data-review-message]').first().screenshot({path:join(screenshots,'web-reminder.png')});
    const h5 = await login(account,'h5');
    phase='mobile reminder read';
    await h5.page.goto(h5.origin + '/#/pages/settings/settings');
    const message = h5.page.locator('[data-review-message]:visible').first();
    await message.waitFor();
    await h5.page.locator('[data-local-review]').screenshot({path:join(screenshots,'h5-reminder.png')});
    if (!item.read) {
      const [read] = await Promise.all([
        h5.page.waitForResponse(isResponse(messages + '/' + item.messageId + '/read','PUT')),
        message.locator('button:visible,uni-button:visible').first().click(),
      ]);
      check(read.ok(),'read not saved');
    }
    await h5.page.locator('[data-review-message="true"]:visible').waitFor();
    await h5.page.locator('[data-account-privacy] .ap-actions .ap-button:visible').first().waitFor();
    check(privacyResponses.size === 2 && !await h5.page.locator('[data-account-privacy] .ap-error').count(),
      'unconfirmed privacy empty state');
    phase='web readback';
    await web.page.reload();
    await web.page.locator('[data-review-message="true"]:visible').waitFor();
    await web.page.locator('[data-review-message="true"]').first().screenshot({path:join(screenshots,'web-readback.png')});
    for (const dev of [web,h5]) {
      check(new URL(dev.page.url()).origin === dev.origin && Boolean(await dev.page.title()), 'wrong message page');
      check(!await dev.page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(), 'framework overlay');
      check(await dev.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
    }
    phase='mobile withdrawal';
    const [withdrawn] = await Promise.all([
      h5.page.waitForResponse(isResponse(permission,'PUT')),
      h5.page.locator('[data-reminder-consent]:visible').click(),
    ]);
    check(!(await elapsed(withdrawn)).granted,'withdrawal failed');
    await web.page.reload();
    await webSwitch.waitFor();
    await web.page.waitForLoadState('networkidle');
    check(!await web.page.locator('[data-review-message]').count(),'revoked reminder remained visible');
    check(!(await operator.call('GET',messages)).some(m => m.messageId===item.messageId),'revoked API result');
    await operator.call('PUT',messages + '/' + item.messageId + '/read',{},[404]);
    check(!counters.errors && !counters.blocked && !counters.failedAssets && !counters.throttles
      && counters.challenges === counters.refreshedReplays && counters.challengeMessages <= counters.challenges,'browser error');
    console.log(JSON.stringify({refreshIdempotent:true,ownerIsolation:true,oneMessage:true,readAcrossDevices:true,withdrawn:true,
      expectedEmptyPrivacy404:[...privacyResponses].map(s=>new URL(s).pathname),expectedConsole404:privacyConsole.size,times}));
  } finally {
    await operator.finish();
    await other.finish();
  }
}

async function repairReadback(account, app, index) {
  const {page, context, mobile, origin} = await login(account, app);
  try {
    phase = app + ' repair readback';
    const target = origin + (mobile ? '/#/pages/b10-report/b10-report' : '/mistakes');
    const path = mobile ? '/mastery/mistakes' : '/learning/mistakes/queue';
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'GET' && r.url().split('?')[0] === apiURL(path)),
      page.goto(target, { waitUntil:'domcontentloaded' }),
    ]);
    const payload = await response.json();
    const rows = (payload.data ?? payload)?.items;
    check(response.ok() && Array.isArray(rows) && rows.length === 1, 'repair projection count');
    const item = rows[0];
    check(item.mistakeStatus === 'MASTERED' && item.repairProgress?.workflowState === 'MASTERED'
      && item.repairProgress.verificationStage === 'D7' && item.repairProgress.isDue === false,
      'repair completion not reflected');
    const card = page.locator('[data-mistake-item="' + item.itemId + '"]:visible');
    await card.waitFor();
    const closed = (await card.locator('[data-closure]').innerText()).trim();
    check(page.url().startsWith(target) && Boolean(await page.title()) && (await card.innerText()).length > 15,
      'wrong repair page');
    check(!await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(), 'framework overlay');
    check(/通过/.test(closed) && await card.locator('[data-start-verified-repair]').count() === 0
      && await page.locator('[data-mistake-item]:visible').count() === 1, 'repair rendered incorrectly');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
    await card.screenshot({path:join(screenshots,'repair-' + index + '-' + app + '.png'),animations:'disabled'});
    if (!mobile) {
      const filters = page.locator('.v2-mistakes-filter button');
      await filters.nth(2).click();
      await card.waitFor({ state:'hidden' });
      await filters.first().click();
      await card.waitFor();
    }
    return String(item.itemId);
  } finally {
    await context.close();
  }
}

// Re-open the last verified day after a service restart. Only login, refresh
// and read-only API calls are allowed. Never advance the clock in this mode.
async function readBoundary() {
  const evidence = progress.at(-1);
  check(evidence.day === Number(lastDay) && clock === evidence.day - 1, 'clock is not at checkpoint');
  counters.boundaryReadbacks = 0;
  for (const [index, account] of accounts.entries()) {
    const prior = evidence.profiles[index];
    let web;
    for (const app of ['web','h5']) {
      const device = await login(account, app);
      try {
        const day = await load(device, evidence.date);
        check(day.emptyReason === 'COMPLETED' && active(day).length === 0 && prior.total > 0
          && day.completedTodayCount === prior.total, 'completion lost across restart');
        if (web) check(web.planId === day.planId && web.planVersion === day.planVersion, 'checkpoint plan mismatch');
        else web = day;
        const facts = databaseFacts(account, evidence.date, day);
        for (const field of ['total','fresh','reviews','vocabularySrs','budget']) {
          check(JSON.stringify(facts[field]) === JSON.stringify(prior[field]), 'checkpoint facts mismatch');
        }
        await device.page.screenshot({path:join(screenshots,'completed-' + evidence.day + '-' + index + '-' + app + '.png'),
          animations:'disabled'});
        counters.boundaryReadbacks++;
      } finally {
        await device.context.close();
      }
    }
  }
  check(counters.boundaryReadbacks === 4 && !counters.errors && !counters.blocked && !counters.failedAssets
    && !counters.throttles && counters.challenges === counters.refreshedReplays
    && counters.challengeMessages <= counters.challenges, 'checkpoint browser error');
}

try {
  check(host === '127.0.0.1' && Array.isArray(progress)
    && (boundary ? progress.length === Number(lastDay) : progress.length < Number(lastDay)), 'invalid progress');
  check(special || clock === progress.length || clock === progress.length - 1, 'clock out of sync');
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  check(mysql?.healthy, 'local database unavailable');
  database = mysql.id;
  if (withWorkbooks) {
    phase = 'workbook catalog';
    books = await bindWorkbooks(database,directory,progress,initial);
  }
  if (options.includes('--place')) {
    check(!progress.length && clock === 0, 'placement already verified');
    for (const account of accounts) {
      phase = 'placement';
      const proof = JSON.parse(run(process.execPath, ['scripts/dev/local-first-day.mjs', account.name,
        String(account.dailyQuotaMinutes)], { timeout: 180000 }));
      check(proof.result === 'PASS' && proof.reviewed === 10, 'placement failed');
    }
  }
  const cert = new X509Certificate(localCertificate());
  const pin = createHash('sha256').update(cert.publicKey.export({format:'der',type:'spki'})).digest('base64');
  browser = await chromium.launch({ channel:process.env.PHRASESTAR_BROWSER ?? 'msedge', headless:true,
    args:['--ignore-certificate-errors-spki-list=' + pin] });
  if (boundary) {
    await readBoundary();
    books?.verify();
  }
  if (reminders) await verifyReminders();
  if (readRepairs) {
    for (const [index, account] of accounts.entries()) {
      const web = await repairReadback(account, 'web', index);
      check(web === await repairReadback(account, 'h5', index), 'repair item differs by device');
    }
    check(!counters.errors && !counters.blocked && !counters.failedAssets && !counters.throttles
      && counters.challenges === counters.refreshedReplays && counters.challengeMessages <= counters.challenges, 'browser error');
  }
  for (; !special && !boundary && current <= Number(lastDay); current++) {
    if (resumeAt > Date.now()) await wait(resumeAt - Date.now());
    const started = Date.now();
    books?.verify();
    if (current > 1) save(clockFile, String(current - 1));
    const date = progress.length ? new Date(Date.parse(progress.at(-1).date) + 86400000).toISOString().slice(0,10) : null;
    let first, second;
    // Only parallelize independent subjects. A given learner's actions
    // remain ordered and both owners must reconcile before the day advances.
    if (options.includes('--parallel-fixtures') && !checks.has(current) && date !== null) {
      const pair = await Promise.allSettled(accounts.map(async (account, index) => {
        try { return await exercise(account, index, date); }
        catch (error) {
          const device = sessions.get(account.name + '-' + ((current + index) % 2 ? 'web' : 'h5'));
          if (device) {
            const screen = await device.page.locator('[data-practice-kind="today"]:visible').first()
              .getAttribute('data-practice-status',{timeout:1000}).catch(() => 'list');
            diagnostics.push({app:device.app,screen,quota:account.dailyQuotaMinutes,
              action:/waiting for response/.test(error.message) ? 'API' : 'UI'});
          }
          throw error;
        }
      }));
      const failed = pair.find(r => r.status === 'rejected');
      if (failed) throw failed.reason;
      [first, second] = pair.map(r => r.value);
      check(first.date === second.date, 'accounts observed different learning days');
    } else {
      first = await exercise(accounts[0], 0, date);
      second = await exercise(accounts[1], 1, first.date);
    }
    phase = 'browser health';
    check(!counters.errors && !counters.blocked && !counters.failedAssets && !counters.throttles
      && counters.challenges === counters.refreshedReplays && counters.challengeMessages <= counters.challenges, 'browser error');
    books?.verify();
    const summary = {day:current, date:first.date, profiles:[first, second],
      ...(books ? {workbookDigest:books.summary.digest} : {})};
    progress.push(summary);
    save(progressFile, JSON.stringify(progress, null, 2));
    console.log(JSON.stringify(summary));
    if (existsSync(pauseFile) && readFileSync(pauseFile,'utf8').trim() === id) break;
    const minimumDay = accounts[1].dailyQuotaMinutes >= 30 ? (minuteMode ? 32000 : 21500) : (minuteMode ? 16000 : 9500);
    if (current < Number(lastDay)) await wait(Math.max(0, minimumDay - (Date.now() - started)));
  }
  console.log(JSON.stringify({ result:special || progress.length === Number(lastDay) ? 'PASS' : 'PAUSED',
    ...(readRepairs ? {repairReadbacks:4} : reminders ? {reminders:true} : {days:progress.length}),
    ...(books ? {catalog:books.summary} : {}), counters, screenshots }));
} catch (error) {
  // Capture only the synthetic practice panel. Never capture the login,
  // browser storage, account details or the full page on a transport error.
  if (!special && /^(web|h5) (answer|open)$/.test(phase)) {
    for (const {page,app,account} of sessions.values()) {
      if (!phase.startsWith(app+' ')) continue;
      try {
        const panel=page.locator('[data-practice-kind="today"]:visible').first();
        if (await panel.count()) {
          const state=await panel.getAttribute('data-practice-status',{timeout:1000});
          const summary=await page.evaluate(()=>({
            completeMarkers:[...document.querySelectorAll('[data-completed-today]')].map(el=>{
              const count=el.getAttribute('data-completed-today')
              return {count:/^[0-9]{1,4}$/.test(count??'')?Number(count):null,
                rendered:el.getClientRects().length>0}
            }),
            visibleAlerts:[...document.querySelectorAll('[role=alert]')].filter(el=>el.getClientRects().length>0).length
          }));
          diagnostics.push({app,quota:account.dailyQuotaMinutes,screen:state,...summary});
          await panel.screenshot({path:join(screenshots,'interruption-'+current+'-'+account.dailyQuotaMinutes+'-'+app+'.png'),
            timeout:3000,animations:'disabled'});
        }
      } catch { diagnostics.push({app,screen:'capture unavailable'}); }
    }
  }
  const frame=error.stack?.match(/local-(?:curriculum-browser|minute-budget)[.]mjs:[0-9]+:[0-9]+/)?.[0];
  const numeric=typeof error.actual==='number' && typeof error.expected==='number'
    ? {actual:error.actual,expected:error.expected} : {};
  console.error(JSON.stringify({ result:'FAIL', phase, day:current, counters, diagnostics, screenshots,
    frame,...numeric,
    error:/^[a-zA-Z0-9 -]{1,64}$/.test(error.message) ? error.message : error.name }));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  const summary={mode:special?mode:boundary?'read-boundary':minuteMode?'minutes':'legacy',probeWords,initialVerifiedDays:startedFrom,
    ...(books ? {catalog:books.summary} : {}),
    targetDay:special?null:Number(lastDay),verifiedDays:progress.length,failed:process.exitCode===1,phase,
    counters,diagnostics:diagnostics.map(({path,...detail})=>detail),timeToFirstByteMs:timingReport(),
    quotaTimeToFirstByteMs:[...perQuota.values()]};
  writeFileSync(join(directory,'browser-' + Date.now() + '.json'),JSON.stringify(summary,null,2),{flag:'wx',mode:0o600});
}
