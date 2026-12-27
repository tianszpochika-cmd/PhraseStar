// Dedicated browser-only transport doubles. These cannot be counted as real IAM or Qwen checks.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

const id = '00000000-0000-4000-8000-000000000123';
const prompt = 'Synthetic course question for a return-to-tab check.';
const message = 'Synthetic teacher answer for the visibility check.';
const note = 'Synthetic reference used only for this browser test.';
const course = { code: 'lab.practice.air', version: 1, title: 'Synthetic check', level: 'A2' };
const source = 'course-' + '1'.repeat(64);
const entry = {
  request_id: id, conversation_id: id, task: 'tutor', available: true,
  text: prompt, reply: message, level: 'A2', goal: 'everyday', scene: null, turn: 1,
};

export function errorScenarios(admin, row) {
  row.mode = 'SIMULATED_TRANSPORT';
  row.expectedErrorMessages = 0;
  const counts = new Map();
  let state = 'catalog-busy';
  const count = key => counts.get(key) ?? 0;
  const exposed = () => state !== 'source-revoked';
  const generic = () => state === 'notes-denied';

  async function respond(route, path) {
    const method = route.request().method();
    counts.set(path, count(path) + 1);
    const send = (payload, status = 200) => route.fulfill({
      status, headers: { 'Cache-Control': 'no-store' }, json: payload,
    });
    const deny = status => send({ detail: 'synthetic_denial' }, status);
    if (admin && method === 'GET' && path === '/audit') return send([]);
    if (admin && method === 'POST' && path === '/turns') return deny(429);
    if (method === 'GET' && path === '/courses') return state === 'catalog-busy' ? deny(429) : send([course]);
    if (method === 'GET' && path === '/knowledge') return deny(403);
    const refs = generic() ? { source_ids: ['synthetic-requests-1'] } :
      { source_ids: [source], course: { code: course.code, version: course.version } };
    if (method === 'GET' && path === '/history') {
      if (state === 'catalog-busy') return send([]);
      return send([exposed() ? { ...entry, ...refs } :
        { ...entry, available: false, text: '', reply: '', source_ids: [] }]);
    }
    if (method === 'GET' && path === '/turns/' + id) {
      if (!exposed()) return deny(403);
      if (state === 'replay-busy') return deny(429);
      return send({
        ...refs, request_id: id, task: 'tutor', state: 'DELIVERED', provider: 'fixture-v1', prompt_version: '1.0.0',
        synthetic: true, result: { message, retry: 'Which rule applies?', course: 'daily-english', goal: 'everyday', turn: 1 },
        fallback: null, reason: null, ...(generic() ? {} : { course: { ...course, note } }),
      });
    }
    row.blocked++;
    return deny(403);
  }

  async function verify(page, lab) {
    const alert = lab.locator('[role=alert]');
    const busy = alert.filter({ hasText: /请求较多|Too many requests/ });
    const refresh = lab.getByRole('button', { name: /刷新|Refresh/ });
    const hidden = async () => {
      const visible = await lab.textContent();
      assert(![message, prompt, note].some(value => visible.includes(value)), 'Unverified text retained');
      assert.equal(await lab.locator('[data-ai-answer], blockquote, [data-ai-source]').count(), 0);
    };
    if (admin) {
      assert.equal(count('/audit'), 1);
      await lab.locator('textarea').fill('Synthetic response test.');
      await lab.locator('[data-ai-submit]').click();
      await busy.waitFor();
      await wait(350);
      assert.equal(count('/turns'), 1);
      assert.equal(count('/audit'), 1);
      row.noExtraAudit = true;
    } else {
      await busy.waitFor();
      assert.equal(count('/courses'), 1);
      assert.equal(count('/history'), 1);
      assert.equal(count('/knowledge'), 0);
      row.initialRequestCount = 2;
      state = 'available';
      await refresh.click();
      const open = lab.locator('.entry').filter({ hasText: prompt });
      await open.click();
      await lab.locator('[data-ai-source]').waitFor();
      assert((await lab.textContent()).includes(note));
      const before = count('/history');
      state = 'source-revoked';
      await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });
      await alert.filter({ hasText: /已撤回|withdrawn/ }).waitFor();
      await hidden();
      assert.equal(count('/history'), before + 1);
      assert.equal(count('/turns/' + id), 1);
      row.focusRevoked = true;
      state = 'replay-busy';
      await refresh.click();
      await open.click();
      await busy.waitFor();
      await wait(350);
      await hidden();
      assert.equal(count('/courses'), 3);
      assert.equal(count('/history'), before + 2);
      row.noAutomaticRetry = true;
      state = 'notes-denied';
      await refresh.click();
      await open.click();
      await alert.filter({ hasText: /权限|access denied/ }).waitFor();
      await hidden();
      assert.equal(count('/knowledge'), 1);
      row.notesHidden = true;
    }
    assert(!row.errors && !row.blocked, 'Unexpected browser failure');
    row.passed = true;
  }
  return { respond, verify };
}
