// L44. One deliberately imperfect account-only practice sheet. No direct write API or DB access.
import assert from 'node:assert/strict';
import { gatewayOrigin, learnerOrigin } from './local-iam.mjs';
import { join } from 'node:path';
import { confirmReview, reviewSource } from '../../packages/domain/src/local-ai/review-source.mjs';

export async function verifyReview(page, lab, row, mode, output, minutes) {
  const progress = gatewayOrigin + '/api/v1/assessment/local-skills?include=progress';
  const endpoint = learnerOrigin + '/__local_ai/turns';
  const read = () => page.waitForResponse(r => r.url() === progress && r.request().method() === 'GET');
  row.mode = mode === '--review-errors' ? 'SIMULATED_TRANSPORT' : 'ACCOUNT_REVIEW';
  row.step = 'select-review';
  await lab.locator('[data-task=review]').click();
  const preview = lab.locator('[data-ai-review-preview]');
  const submit = lab.locator('[data-ai-submit]');
  await preview.waitFor();
  assert(await submit.isDisabled() && !await lab.locator('[data-ai-benchmark], textarea').count());
  assert.equal(row.calls.filter(([method]) => method === 'POST').length, 0);
  if (mode === '--review-errors') {
    let unexpected = 0, test = 'denied';
    await page.route(endpoint, route => { unexpected++; return route.abort(); });
    await page.route(progress, route => {
      if (route.request().method() !== 'GET') return route.fallback();
      const headers = { 'Access-Control-Allow-Origin': learnerOrigin, 'Access-Control-Allow-Credentials': 'true' };
      if (test === 'denied') return route.fulfill({ status: 403, headers, json: { code: 'synthetic_denied' } });
      if (test === 'offline') return route.abort();
      return route.fulfill({ status: 200, headers, json: { data: { history: [], unlocked: false, revision: test === 'changed' ? 7 : 6,
        progress: { exams: 1, expired: 0, dictations: 0, dictationMatches: 0, writings: 0, repairs: 0, repairMatches: 0, serverNow: 50,
          skills: [{ paper: 'CET4', skill: 'grammar', total: 4, correct: 3, unclassified: 0, unanswered: 0 }],
          mistakes: [{ paper: 'CET4', skill: 'grammar', question: 1, state: 'PENDING_RETRY', due: true, nextAt: 1, wrongCount: 1 }] } } } });
    });
    row.step = test = 'offline';
    await preview.click();
    await lab.locator('[role=alert]').filter({hasText:/暂不可用|unavailable/}).waitFor();
    assert(await submit.isDisabled() && !await lab.locator('[data-ai-review-empty], [data-ai-review-previewed]').count());
    row.offline = true;
    row.step = test = 'ready';
    await preview.click();
    await lab.locator('[data-ai-review-consent]').check();
    row.step = test = 'changed';
    await submit.click();
    await lab.locator('[role=alert]').filter({ hasText:/已变化|changed/ }).waitFor();
    assert(await submit.isDisabled() && !await lab.locator('[data-ai-review-previewed]').count());
    row.changed = true;
    row.step = test = 'denied';
    // The existing authenticated API client redirects a 403 to the application-wide
    // forbidden page. Verify the status, the disappearance of the lab, and no model request.
    const [denied] = await Promise.all([read(), preview.click()]);
    assert.equal(denied.status(), 403);
    await page.waitForURL(url => url.origin === learnerOrigin && url.pathname === '/forbidden');
    await lab.waitFor({state:'detached'});
    assert.equal(unexpected, 0);
    row.denied = row.noSubmission = true;
    row.passed = !row.blocked && !row.errors;
    delete row.step;
    return;
  }
  row.step = 'preview';
  const [response] = await Promise.all([read(), preview.click()]);
  assert(response.ok());
  const first = reviewSource(await response.json());
  assert(await submit.isDisabled());
  if (mode === '--review-empty') {
    assert.equal(first.snapshot.length, 0);
    await lab.locator('[data-ai-review-empty]').waitFor();
    assert(!await lab.locator('[data-ai-review-consent]').count());
    assert(row.calls.every(([method]) => method === 'GET'));
    row.noSubmission = row.empty = true;
  } else {
    assert(first.snapshot.length);
    row.snapshot = first.snapshot;
    const view = lab.locator('[data-ai-review-previewed]');
    await view.waitFor();
    await lab.locator('[data-ai-minutes]').selectOption(String(minutes));
    row.minutes = minutes;
    await lab.locator('[data-ai-review-consent]').check();
    await lab.screenshot({path:join(output,'confirmed-summary.png'), animations:'disabled'});
    assert(row.calls.every(([method]) => method === 'GET'));
    row.step = 'submit-confirmed';
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original.apply(window, args);
        const url = new URL(response.url);
        if (url.origin === location.origin && /^\/__local_ai\/turns\/[a-f0-9-]{36}\/events$/.test(url.pathname)
          && response.ok && response.headers.get('content-type')?.startsWith('text/event-stream')) {
          window.reviewProof = response.clone().text().then(raw => {
            const last = raw.replaceAll('\r', '').split('\n\n').find(chunk => chunk.startsWith('event: final\ndata: '));
            if (!last) return null;
            const final = JSON.parse(last.slice('event: final\ndata: '.length));
            if (final.task !== 'review' || final.synthetic !== true || final.provider !== 'qwen4-35b-a3b-local'
                || final.benchmark_input_digest || !final.review_evidence) return null;
            return {
              preview: final.review_evidence, delivered: final.state === 'DELIVERED',
              version: final.prompt_version,
              chinese: final.result?.candidates?.every(c => (c.reason.match(/[一-鿿]/g) ?? []).length >= 6),
              languageRetries: (final.validation_failures ?? []).filter(v => v === 'advice_language').length,
            };
          }).catch(() => null);
        }
        return response;
      };
    });
    const [rechecked, result] = await Promise.all([read(), page.waitForResponse(r =>
      r.url() === endpoint && r.request().method() === 'POST'), submit.click()]);
    assert.equal(result.status(),202);
    assert.deepEqual(reviewSource(await rechecked.json()), first);
    const sent = result.request().postDataJSON();
    assert.deepEqual(sent, confirmReview(first, minutes));
    row.noRawInput = true;
    const id = (await result.json()).request_id;
    row.step = 'suggestion';
    await lab.locator('[data-ai-review-confirmed]').or(lab.locator('[role=alert]')).first().waitFor({timeout:195000});
    const proof = await page.evaluate(() => window.reviewProof);
    assert(proof && /^\d+\.\d+\.\d+$/.test(proof.version));
    row.version = proof.version;
    row.chinese = proof.chinese;
    row.languageRetries = proof.languageRetries;
    assert.deepEqual(proof.preview, {source:'local-skills-v1', confirmed:true, minutes, snapshot:first.snapshot});
    assert(proof.delivered && proof.chinese);
    assert(await lab.locator('[data-ai-review-confirmed]').isVisible());
    assert(!await lab.locator('[data-ai-review-consent]').isChecked());
    row.confirmed = true;
    await lab.locator('[data-ai-answer]').screenshot({path:join(output,'review-answer.png'),animations:'disabled'});
    const [withdrawn] = await Promise.all([page.waitForResponse(r => r.request().method() === 'DELETE' &&
      r.url() === endpoint + '/' + id + '/suggestion'), lab.getByRole('button', {name:/撤销建议|Withdraw advice/}).click()]);
    const cleared = await withdrawn.json();
    assert(withdrawn.ok() && cleared.state === 'WITHDRAWN' && cleared.result === null && !cleared.review_evidence);
    row.withdrawn = true;
    const [after] = await Promise.all([read(), preview.click()]);
    assert.deepEqual(reviewSource(await after.json()), first);
    row.sameProgress = true;
  }
  row.passed = !row.errors && !row.blocked && row.calls.every(([, status]) => status >= 200 && status < 300);
  delete row.step;
}

export async function prepareReviewSample(page, alias, row) {
  assert.equal(alias, 'learner45');
  assert.equal(learnerOrigin, 'http://127.0.0.1:18180');
  assert.equal(gatewayOrigin, 'http://127.0.0.1:18070');
  const route = gatewayOrigin + '/api/v1/assessment/local-skills';
  const watch = (method = 'GET', suffix = '') =>
    page.waitForResponse(reply => reply.url() === route + suffix && reply.request().method() === method);
  async function open() {
    await page.goto(learnerOrigin + '/listening?localPractice=1');
    const [state, progress] = await Promise.all([
      watch(), watch('GET', '?include=progress'), page.locator('[data-skills-toggle]').click(),
    ]);
    assert(state.ok() && progress.ok());
    return [(await state.json()).data, (await progress.json()).data];
  }
  row.step = 'inspect-untouched';
  const [initial, prior] = await open();
  assert(!initial.active && !initial.unlocked && initial.revision === 0 && initial.history.length === 0);
  assert(prior.revision === 0 && prior.progress.exams === 0 && prior.progress.expired === 0
    && prior.progress.mistakes.length === 0 && prior.progress.skills.length === 0);
  row.initial = { revision: 0, exams: 0, mistakes: 0 };
  let revision = 0;
  // The shared browser harness is normally read-only. Only these six exact,
  // user-authorized form actions are needed for this isolated account.
  let posts = 0;
  await page.route(route, async intercepted => {
    const request = intercepted.request();
    if (request.method() !== 'POST') return intercepted.fallback();
    const data = request.postDataJSON();
    if (posts === revision && revision < 6 && data.expectedRevision === revision &&
        data.action === (revision === 0 ? 'START' : revision === 5 ? 'SUBMIT' : 'CHOOSE')
        && (revision !== 0 || data.paper === 'CET4')
        && Object.keys(data).every(key => ['action', 'expectedRevision', 'paper', 'attemptId', 'question', 'option'].includes(key))) {
      posts++;
      return intercepted.continue();
    }
    return intercepted.fallback();
  });
  const act = async selector => {
    const [receipt, view] = await Promise.all([watch('POST'), watch(), page.locator(selector).click()]);
    assert.equal(receipt.status(), 200);
    assert.equal(view.status(), 200);
    const state = (await view.json()).data;
    assert.equal((await receipt.json()).data.revision, ++revision);
    assert.equal(state.revision, revision);
    await page.locator('[data-skills-refresh]:not([disabled])').waitFor();
    return state;
  };
  row.step = 'start-once';
  await page.locator('[data-skills-mode=exam]').click();
  const first = await act('[data-skills-start=CET4]');
  assert.equal(first.active.status, 'RUNNING');
  assert.deepEqual(first.active.questions.map(item => item.skill), ['reading', 'grammar', 'vocabulary', 'grammar']);
  row.step = 'select';
  for (const [index, choice] of [1, 0, 2, 0].entries()) {
    const saved = await act('[data-skills-question="' + index + '"] [data-skills-option="' + choice + '"]');
    assert.equal(saved.active.attemptId, first.active.attemptId);
    assert.equal(saved.active.selections[index], choice);
  }
  row.step = 'submit-once';
  const final = await act('[data-skills-submit]');
  assert(!final.active && final.history.length === 1);
  row.step = 'reopen';
  const [saved, proof] = await open();
  assert.equal(posts, 6);
  assert(!saved.active && saved.history.length === 1);
  const item = saved.history[0];
  assert(item.attemptId === first.active.attemptId && item.materialVersion === 'local-skills-v1');
  assert.equal(item.activity, 'CET4');
  assert(item.correct === 3 && item.total === 4 && !item.expired);
  assert.equal(proof.revision, revision);
  const progress = proof.progress;
  assert.equal(progress.exams, 1);
  assert.equal(progress.mistakes.length, 1);
  const mistake = progress.mistakes[0];
  assert(mistake.skill === 'grammar' && mistake.wrongCount === 1 && mistake.due === true);
  row.final = { revision, exams: 1, correct: 3, total: 4, skill: 'grammar', misses: 1, due: 1 };
  row.passed = row.errors === 0 && row.blocked === 0;
  delete row.step;
}
