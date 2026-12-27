// Local, authenticated browser exercise only. Fixed samples and an already running experiment.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { root, run } from './windows/local.mjs';
import { assertCourseRecord } from './local-ai-provenance.mjs';

const cases = JSON.parse(readFileSync(join(root, 'ai/evals/datasets/local-teaching-1.json'), 'utf8'));
const requireResult = ok => { if (!ok) throw new Error('Unexpected synthetic benchmark response'); };

async function observe(page, input) {
  await page.evaluate(sample => {
    window.labSample = sample;
    window.labEvidence = null;
    if (window.labObserver) return;
    window.labObserver = true;
    const original = window.fetch;
    window.fetch = async (...args) => {
      if (args[0] === '/__local_ai/turns' && args[1]?.method === 'POST') {
        // Observe the exact submission. Only a signed sample identifier, never an account
        // snapshot, may be submitted in the isolated review benchmark.
        const payload = JSON.parse(args[1].body);
        if (payload.task !== window.labSample.task || payload.text !== window.labSample.text ||
          payload.benchmark !== window.labSample.benchmark)
          throw new Error('Benchmark input changed');
        window.labPosted = payload;
      }
      const response = await original.apply(window, args);
      const url = new URL(response.url);
      if (url.origin === location.origin && /^\/__local_ai\/turns\/[a-f0-9-]{36}\/events$/.test(url.pathname)
          && response.ok && response.headers.get('content-type')?.startsWith('text/event-stream')) {
        window.labEvidence = response.clone().text().then(text => {
          const chunks = [];
          let record, progress = 0;
          for (const line of text.replaceAll('\r', '').split('\n\n')) {
            if (!line) continue;
            const [event, value] = line.split('\n');
            const data = JSON.parse(value.slice(6));
            if (event === 'event: final') record = data;
            if (event === 'event: progress') progress = data.fragments;
            if (event === 'event: delta') chunks.push(data.chunk);
          }
          if (!record?.synthetic || record.provider !== 'qwen4-35b-a3b-local') return null;
          return { record, progress, deltas: chunks.length, input: window.labPosted,
            reconstructed: chunks.length > 0 && JSON.stringify(JSON.parse(chunks.join(''))) === JSON.stringify(record.result) };
        }).catch(() => null);
      }
      return response;
    };
  }, input);
}

export async function managed({ page, lab, row, origin, admin, postTurn, eraseOwn, keepTutor }) {
  const assigned = cases.filter(entry => (entry.input.task === 'content') === admin);
  const samples = [], auditReads = [];
  const audit = new Map();
  page.on('response', response => {
    if (response.url() === origin + '/__local_ai/audit' && response.ok()) {
      auditReads.push(response.json().then(items => {
        for (const item of items) audit.set(item.request_id, item.attempts);
      }).catch(() => {}));
    }
  });
  try {
    // Run all safety gates first so the next selective-delete audit can verify zero model attempts.
    for (const mode of ['blocked', 'positive', 'counterexample']) {
      for (const entry of assigned) {
        const body = { ...entry.input, ...(mode === 'blocked' ? { text: entry.negative } :
          mode === 'counterexample' ? entry.counterexample : {}) };
        const task = body.task;
        row.step = task + '-' + mode;
        await wait(9000);
        if (!admin) await lab.locator('[data-task="' + task + '"]').click();
        if (task === 'tutor') await lab.locator('[data-ai-course]').selectOption(entry.code);
        else if (task === 'review') await lab.locator('[data-ai-benchmark]').selectOption(mode);
        else await lab.locator('form select').first().selectOption(body.level ?? 'A1');
        if (body.scene) await lab.locator('form select').last().selectOption(body.scene);
        if (task !== 'review') await lab.locator('textarea').fill(body.text);
        await observe(page, task === 'review' ? { task, benchmark: mode } : body);
        const start = Date.now();
        const id = await postTurn(page, lab, origin);
        const answer = lab.locator('[data-ai-answer]');
        await answer.or(lab.locator('[role=alert]')).first().waitFor({ timeout: 195000 });
        await lab.locator('[data-ai-submit]').waitFor();
        const evidence = await page.evaluate(() => window.labEvidence);
        requireResult(evidence && evidence.record.request_id === id && evidence.record.task === task);
        const delivered = evidence.record.state === 'DELIVERED';
        requireResult(await answer.isVisible() === delivered);
        if (task === 'tutor') {
          requireResult(evidence.input.course.code === row.catalog.code && evidence.input.course.version === row.catalog.version);
          if (delivered) assertCourseRecord(evidence.record, row.catalog);
        }
        samples.push({ ...evidence, mode, task, ms: Date.now() - start });
        console.log(JSON.stringify({ task, mode, state: evidence.record.state, reason: evidence.record.reason }));
        if (delivered && ['tutor', 'roleplay'].includes(task)) {
          const owned = lab.locator('.history-item').filter({ hasText: body.text });
          await owned.first().waitFor();
          requireResult(await owned.count() === 1);
          const [replay] = await Promise.all([
            page.waitForResponse(r => r.url() === origin + '/__local_ai/turns/' + id && r.ok()),
            owned.locator('.entry').click(),
          ]);
          const saved = await replay.json();
          requireResult(saved.request_id === id && JSON.stringify(saved.result) === JSON.stringify(evidence.record.result));
          if (task === 'tutor') {
            assertCourseRecord(saved, row.catalog);
            requireResult(JSON.stringify(saved.source_ids) === JSON.stringify(evidence.record.source_ids));
          }
          await lab.locator('blockquote').waitFor();
          await eraseOwn(page, lab, owned, origin, id);
          await wait(6000);
        }
      }
    }
  } finally {
    await page.waitForLoadState('networkidle');
    await Promise.all(auditReads);
    for (const sample of samples) sample.attempts = audit.get(sample.record.request_id);
    // Use the unchanged Python checks. Only fixed synthetic inputs and typed model replies are sent
    // via stdin; only the derived signals are returned to the evidence file.
    const output = run(join(root, '.runtime/phase2-venv/Scripts/python.exe'), ['-c',
      'import sys,json;from local_lab.teaching_check import grade_managed;print(json.dumps(grade_managed(json.load(sys.stdin))))'],
      { cwd: join(root, 'services/ai-orchestrator'), input: JSON.stringify(samples), env: { ...process.env, PYTHONUTF8: '1' } });
    row.samples = JSON.parse(output);
    if (keepTutor && !admin) {
      const review = run(join(root, '.runtime/phase2-venv/Scripts/python.exe'), ['-c',
        'import sys,json;from local_lab.teaching_check import archive_managed;print(archive_managed(json.load(sys.stdin)))'],
        { cwd: join(root, 'services/ai-orchestrator'), input: JSON.stringify(samples.filter(e => e.task === 'tutor')),
          env: { ...process.env, PYTHONUTF8: '1' } });
      requireResult(review === 'not_saved' || /^tutor-review-[0-9a-f-]{36}\.json$/.test(review));
      row.manualReview = review;
    }
    row.passed = samples.length === assigned.length * 3 && row.samples.every(sample => sample.passed) &&
      !row.errors && !row.blocked &&
      row.calls.every(([, status]) => status >= 200 && status < 300);
    if (!row.passed) process.exitCode = 1;
    if (row.passed) delete row.step;
  }
}
