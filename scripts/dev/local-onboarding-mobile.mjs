// L36-03. A new isolated adult learner in local H5. Every business write must
// come from the visible client. Keep credentials, bearer data and answers out of output.
import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newBrowserLearner, localClient, requiredDocuments } from './local-learner.mjs';
import { localCertificate, gatewayOrigin, iamOrigin } from './local-iam.mjs';
import { localBrowserContext, loginUrl, onboardingDiagnostics } from './local-browser-policy.mjs';
import { checkDocker, containers, run, root } from './windows/local.mjs';

const { host, services } = JSON.parse(readFileSync(join(root, 'config/local-ports.json'), 'utf8'));
const origin = 'http://' + host + ':' + services['mobile-h5-dev'].port;
const api = gatewayOrigin + '/api/v1';
const registerUrl = iamOrigin + '/api/v1/auth/register';
const goal = 'WORKPLACE_DAILY';
const level = 'B2';
const quota = 15;
const year = 1995;
const placement = '/assessment/placement/sessions';
const ensure = '/learning/plans:ensure';
const consent = '/iam/consents';
const gate = '/iam/adult-gate';
const targets = '/learner/targets';
const counters = { blocked: 0, errors: 0, registration: 0, logins: 0, adult: 0,
  consents: 0, targets: 0, sessions: 0, answers: 0, plans: 0, expectedAbsences: 0, consentRequired: 0 };
const failures = [], gates = [], granted = new Set(), displayed = new Set(), chosen = [];
const diagnostics = [];
let stage = 'arguments', browser, actor, screenshotDir, issued, reportId, planId, capturedDocuments;
const hash = value => createHash('sha256').update(value).digest('hex');
const clean = value => !/(?:password|identifier)/i.test(value ?? '');
const pagePath = name => '/#/pages/' + name + '/' + name;
const locationIs = name => url => url.origin === origin && url.hash.split('?')[0] === pagePath(name).slice(1);
const matches = (url, method) => response => response.url() === url && response.request().method() === method;

function allowedWrite(method, path, body) {
  if (method === 'POST' && path === gate) {
    return body.confirmed === true && body.birthYear === year && body.policyVersion === 'b30-adult-v1';
  }
  if (method === 'PUT' && path === consent) {
    const doc = capturedDocuments?.find(x => x.type === body.type);
    return displayed.has(body.type) && doc && body.version === doc.version &&
      body.expectedDocumentDigest === doc.expectedDocumentDigest && body.decision === 'ACCEPTED';
  }
  if (method === 'PUT' && path === targets) {
    return granted.size === 3 && body.goalCode === goal && body.targetLevel === level &&
      body.dailyQuotaMinutes === quota && body.status === 'ACTIVE';
  }
  if (method === 'POST' && path === placement) {
    return counters.targets === 1 && Object.keys(body).length === 0;
  }
  if (method === 'POST' && issued && path === placement + '/' + issued + '/responses') {
    return body.itemSequence === counters.answers + 1 && body.candidateResponse?.responseType === 'CHOICE'
      && body.candidateResponse.selectedOptionIds?.length === 1 && !/correctOption|answerRule|scoreBucket/.test(JSON.stringify(body));
  }
  return method === 'POST' && path === ensure && counters.answers === 10 &&
    typeof body.placementReportId === 'string' && body.placementReportId.length > 0 && !body.skippedSessionId;
}

async function makePage(registering) {
  const context = await localBrowserContext(browser, origin, { viewport: { width: 390, height: 844 },
    hasTouch: true, reducedMotion: 'reduce', locale: 'zh-CN' }, () => counters.blocked++);
  await context.route('**/*', route => {
    const req = route.request(), url = req.url(), method = req.method();
    if (method === 'POST' && (url === registerUrl || url === loginUrl)) {
      const payload = req.postDataJSON();
      if (url === (registering ? registerUrl : loginUrl) && payload.identifier === actor.identifier &&
        payload.password === actor.password) return route.continue();
      counters.blocked++;
      return route.abort('blockedbyclient');
    }
    if (!registering && url.startsWith(api + '/') && ['PUT', 'POST'].includes(method) &&
        clean(req.postData()) && allowedWrite(method, url.slice(api.length), req.postDataJSON() ?? {})) {
      return route.continue();
    }
    return route.fallback();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(22000);
  const messages=onboardingDiagnostics(page);
  diagnostics.push(messages);
  page.on('pageerror', () => counters.errors++);
  page.on('response', res => {
    const url = res.url(), method = res.request().method();
    if (method === 'OPTIONS') return;
    if (url === registerUrl && method === 'POST' && res.status() === 201) counters.registration++;
    if (url === loginUrl && method === 'POST' && res.status() === 200) counters.logins++;
    if (!url.startsWith(api + '/') && !url.startsWith(iamOrigin + '/api/v1/')) return;
    const path = new URL(url).pathname.slice('/api/v1'.length);
    if (res.status() >= 400) {
      const expected = method === 'GET' && res.status() === 404 &&
        (path === targets && !counters.targets || path === placement + '/latest' && !issued ||
          path === '/learning/plans/current' && !counters.plans);
      if (method === 'GET' && res.status() === 403 && path === targets && !granted.size) {
        messages.expected(res);
        gates.push(res.json().then(body => {
          if ((body.error?.code ?? body.code) === 'CONSENT_REQUIRED' && !body.data) counters.consentRequired++;
          else failures.push({ method, status: res.status(), family: 'targets' });
        }).catch(() => failures.push({ method, status: res.status(), family: 'unreadable' })));
        return;
      }
      if (expected) {
        messages.expected(res);
        counters.expectedAbsences++;
      }
      else failures.push({ method, status: res.status(), family: path.split('/')[1], stage,
        endpoint: [targets, '/learner/profile', '/learner/preferences', '/learner/home', placement + '/latest']
          .includes(path) ? path : 'other' });
      return;
    }
    if (method === 'POST' && path === gate) counters.adult++;
    if (method === 'PUT' && path === consent) {
      counters.consents++;
      granted.add(res.request().postDataJSON().type);
    }
    if (method === 'PUT' && path === targets) counters.targets++;
    if (method === 'POST' && path === placement) counters.sessions++;
    if (method === 'POST' && path.endsWith('/responses')) counters.answers++;
    if (method === 'POST' && path === ensure) {
      counters.plans++;
      reportId = res.request().postDataJSON().placementReportId;
    }
  });
  return page;
}

async function clickAndWait(page, url, method, control, allowed = [200]) {
  const [res] = await Promise.all([page.waitForResponse(matches(url, method)), control.click()]);
  assert(allowed.includes(res.status()), 'Unexpected response');
  return res;
}

async function checkScreen(page, name) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    !document.querySelector('vite-error-overlay,webpack-dev-server-client-overlay')));
  // Only post-login learning views with synthetic, non-personal content.
  await page.screenshot({ path: join(screenshotDir, name + '.png'), animations: 'disabled' });
}

async function registration() {
  stage = 'registration';
  const page = await makePage(true);
  await page.goto(origin + pagePath('register'));
  await page.locator('#mobile-register-identifier:visible').fill(actor.identifier);
  await page.locator('#mobile-register-password:visible').fill(actor.password);
  await page.locator('#mobile-register-confirm:visible').fill(actor.password);
  const response = await clickAndWait(page, registerUrl, 'POST', page.locator('.register-submit:visible'), [201]);
  actor.registered(response);
  await page.waitForURL(locationIs('onboarding'));
  await page.locator('#mobile-onboarding-year:visible').waitFor();
  stage = 'registration logout';
  await Promise.all([page.waitForURL(locationIs('login')), page.locator('#mobile-onboarding-exits .onboarding-text:visible').last().click()]);
  await page.context().close();
}

async function signIn() {
  stage = 'login';
  const page = await makePage(false);
  await page.goto(origin + pagePath('login'));
  await page.locator('input[name=identifier]:visible').first().fill(actor.identifier);
  await page.locator('input[name=password]:visible').first().fill(actor.password);
  await clickAndWait(page, loginUrl, 'POST', page.locator('.login-submit:visible'));
  await page.waitForURL(locationIs('onboarding'));
  return page;
}

async function onboarding(page) {
  stage = 'adult gate';
  const primary = page.locator('.onboarding-primary:visible');
  await page.locator('#mobile-onboarding-year:visible').fill(String(year));
  assert.equal(await primary.getAttribute('aria-disabled'), 'true');
  await page.locator('#mobile-onboarding-age:visible').click();
  const documents = page.waitForResponse(matches(api + '/iam/principal/me', 'GET'));
  await clickAndWait(page, api + gate, 'POST', primary);
  stage = 'required documents';
  await page.locator('.onboarding-document:visible').first().waitFor();
  assert.equal(await page.locator('.onboarding-document:visible').count(), 3);
  const snapshot = (await (await documents).json()).data;
  capturedDocuments = requiredDocuments(snapshot);
  for (const doc of capturedDocuments) {
    assert.equal(await primary.getAttribute('aria-disabled'), 'true');
    const open = page.locator('#mobile-onboarding-doc-open-' + doc.type + ':visible');
    assert((await open.innerText()).includes(doc.version));
    await open.click();
    const text = await page.locator('#mobile-onboarding-doc-' + doc.type + ' .onboarding-document-text:visible').innerText();
    assert(text.startsWith('本地验收样例') && hash(text) === doc.expectedDocumentDigest);
    displayed.add(doc.type);
  }
  assert.equal(counters.consents, 0);
  stage = 'accept documents';
  await primary.click();
  const choice = page.locator('[data-goal-code="' + goal + '"]:visible');
  await choice.waitFor();
  assert.equal(granted.size, 3);
  assert.equal(counters.consents, 3);
  stage = 'goal';
  await choice.click();
  const minutes = page.locator('.onboarding-quota:visible').filter({ hasText: /15\s*分钟/ });
  await minutes.click();
  assert.equal(await choice.getAttribute('aria-pressed'), 'true');
  assert.equal(await minutes.getAttribute('aria-pressed'), 'true');
  await checkScreen(page, 'goal');
  await clickAndWait(page, api + targets, 'PUT', primary);
  await page.waitForURL(locationIs('assessment'));
}

async function answerQuestions(page) {
  stage = 'placement guide';
  const started = await clickAndWait(page, api + placement, 'POST', page.locator('#assessment-start:visible'), [201]);
  const body = (await started.json()).data;
  assert(body?.manifest?.totalItemCount === 10 && /^asess_[a-z0-9_.:-]+$/i.test(body.sessionId));
  issued = body.sessionId;
  const stems = new Set(), ids = new Set();
  const sealed = data => !/"(?:answerRule|correctAnswer|correctOption|answerOptionId|explanation|outcome)"\s*:/.test(JSON.stringify(data));
  assert(sealed(body));
  const sessionUrl = api + placement + '/' + issued;
  for (let n = 1; n <= 10; n++) {
    stage = 'placement ' + n;
    const card = page.locator('#assessment-question:visible');
    await card.locator('.assessment-stem').waitFor();
    const stem = (await card.locator('.assessment-stem').innerText()).trim();
    assert(stem && !stems.has(stem), 'Question not advanced');
    stems.add(stem);
    const opts = card.locator('.assessment-option:visible');
    const count = await opts.count();
    assert(count >= 2);
    const option = opts.nth((n - 1) % count);
    const optionId = (await option.getAttribute('id'))?.replace(/^assessment-option-/, '');
    assert(optionId && /^[a-z][a-z0-9_.:-]*$/.test(optionId));
    await option.click();
    await card.locator('.assessment-option.is-selected:visible').waitFor();
    // Match the application's real request, never inject a synthetic grade.
    const clicking = clickAndWait(page, sessionUrl + '/responses', 'POST', page.locator('#assessment-submit:visible'));
    const [response, ensured] = await Promise.all([
      clicking,
      n === 10 ? page.waitForResponse(matches(api + ensure, 'POST')) : null,
    ]);
    const input = response.request().postDataJSON();
    assert(input.itemSequence === n && Number.isSafeInteger(input.itemId) && !ids.has(input.itemId));
    ids.add(input.itemId);
    assert(input.candidateResponse?.selectedOptionIds?.[0] === optionId);
    chosen.push(optionId);
    const answer = (await response.json()).data;
    assert(answer.acceptedSequence === n && !Object.hasOwn(answer, 'outcome'));
    if (n < 10) {
      assert(sealed(answer));
      await page.waitForFunction(previous => {
        const stem = document.querySelector('#assessment-question .assessment-stem');
        return stem && stem.innerText.trim() && stem.innerText.trim() !== previous;
      }, stem);
    } else {
      assert(ensured && [200, 201].includes(ensured.status()));
      const receipt = (await ensured.json()).data;
      planId = receipt.planId;
      assert(typeof planId === 'string' && planId.length > 0);
    }
  }
  stage = 'placement result';
  await page.locator('#assessment-report [data-placement-card]:visible').waitFor();
  await page.waitForLoadState('networkidle');
  await page.locator('#assessment-today:not([aria-disabled="true"]):visible').waitFor();
  await checkScreen(page, 'result');
  await page.locator('#assessment-today:visible').click();
  await page.waitForURL(locationIs('today'));
  const rows = page.locator('[data-due-item-id]:visible');
  await rows.first().waitFor();
  await checkScreen(page, 'today');
  const initial = await rows.evaluateAll(els => els.map(el => el.getAttribute('data-due-item-id')));
  stage = 'H5 reload';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await rows.first().waitFor();
  const reloaded = await rows.evaluateAll(els => els.map(el => el.getAttribute('data-due-item-id')));
  assert.deepEqual(reloaded, initial);
  assert.equal(counters.registration, 1);
  assert.equal(counters.logins, 1);
  assert.equal(counters.adult, 1);
  assert.equal(counters.targets, 1);
  assert.equal(counters.consents, 3);
  assert.equal(counters.sessions, 1);
  assert.equal(counters.answers, 10);
  assert.equal(counters.plans, 1);
  return reloaded;
}

async function verifyOwner(mysql, rendered) {
  stage = 'owner readback';
  const client = localClient();
  try {
    await client.start(actor.alias);
    const read = path => client.call('GET', path);
    const me = await read('/iam/principal/me');
    assert(me.status === 'ACTIVE' && me.consentState?.accepted === true && /^[a-f0-9-]{36}$/.test(me.principalId));
    const consentData = await read(consent);
    for (const doc of capturedDocuments) {
      assert(consentData.items.some(row => row.type === doc.type && row.decision === 'ACCEPTED'
        && row.document?.digest === doc.expectedDocumentDigest && row.document?.version === doc.version));
    }
    const target = await read(targets);
    assert(target.goalCode === goal && target.targetLevel === level && target.dailyQuotaMinutes === quota);
    const session = await read(placement + '/latest');
    assert(session.sessionId === issued && session.status === 'COMPLETED' &&
      session.acceptedSequence === 10 && session.completedResult?.reportId === reportId);
    const report = await read('/assessment/placement/reports/' + encodeURIComponent(reportId) + '?include=review');
    assert(report.reportId === reportId && report.review?.items?.length === 10);
    assert(report.review.items.every((item, i) => item.sequence === i + 1 && item.selectedOptionId === chosen[i] &&
      item.explanation?.['zh-CN'] && item.explanation?.['en-US'] &&
      item.outcome === (item.answerOptionId === chosen[i] ? 'FULL' : 'ZERO')));
    const plan = await read('/learning/plans/current');
    const today = await read('/learning/today');
    assert(plan.planId === planId && today.planId === planId && today.targetMinutes === quota && plan.targetMinutes === quota);
    assert(today.items.length > 0 && today.emptyReason === 'READY' && today.completedTodayCount === 0);
    assert.deepEqual(plan.tasks.map(i => i.itemId), today.items.map(i => i.itemId));
    assert.deepEqual(rendered, today.items.filter(i => i.arrangement === 'DUE').map(i => i.itemId));
    stage = 'database proof';
    const check = ['p1_placement_session', 'p1_placement_response', 'p1_placement_result']
      .map(table => "SELECT COUNT(*) FROM " + table + " WHERE tenant_id='platform' AND SHA2(principal_id,256)='" +
        hash(me.principalId) + "';").join('\n');
    const rows = run('docker', ['exec', '-i', mysql.id, 'sh', '-ec',
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB assessment_service'],
      { input: 'START TRANSACTION READ ONLY;\n' + check + '\nCOMMIT;\n' });
    assert.deepEqual(rows.split(/\r?\n/).map(Number), [1, 10, 1]);
    await Promise.all(gates);
    assert.equal(failures.length + counters.errors + counters.blocked, 0);
    return { result: 'PASS', surface: 'H5', goal, level, minutes: quota, tasks: rendered.length,
      reviewed: report.review.items.length, sqlCounts: [1, 10, 1], ...counters, screenshotDir };
  } finally { await client.finish(); }
}

async function runOnboarding() {
  assert(process.argv.length === 3 && process.argv[2] === '--verify');
  assert(origin === 'http://127.0.0.1:18183' && gatewayOrigin === 'http://127.0.0.1:18070'
    && iamOrigin === 'https://127.0.0.1:18087' && !process.env.PHRASESTAR_REHEARSAL_ID);
  stage = 'local guards';
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  assert(mysql?.healthy);
  const pin = createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
    .export({ type: 'spki', format: 'der' })).digest('base64');
  actor = newBrowserLearner('h5');
  screenshotDir = mkdtempSync(join(tmpdir(), 'h5-onboarding-'));
  browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--ignore-certificate-errors-spki-list=' + pin] });
  await registration();
  const page = await signIn();
  await onboarding(page);
  const rendered = await answerQuestions(page);
  await page.context().close();
  const verified=await verifyOwner(mysql, rendered);
  const reports=diagnostics.map(d=>d.report());
  counters.consoleErrors=reports.reduce((n,row)=>n+row.consoleErrors,0);
  assert.equal(counters.consoleErrors,0);
  return {...verified,diagnostics:reports};
}

try {
  console.log(JSON.stringify(await runOnboarding()));
} catch (error) {
  const line = error.stack?.split('\n').find(s => s.includes('local-onboarding-mobile.mjs:'))?.match(/mjs:(\d+)/)?.[1];
  console.error(JSON.stringify({ result: 'FAIL', stage, name: error.name, line, ...counters,
    failures: failures.slice(-8), screenshotDir }));
  process.exitCode = 1;
} finally {
  await browser?.close();
}

