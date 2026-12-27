import test from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { Readable } from 'node:stream';
import { buildCurriculum } from '../../scripts/content/local-curriculum.mjs';
import { grade, newTasks, replaceTrialSnapshot, sentencePieces, validDate, withTrial } from '../../scripts/content/course-trial-session.mjs';
import { interactive, rehearse } from '../../scripts/content/course-trial.mjs';
import { speak } from '../../scripts/content/trial-pronunciation.mjs';

const first = '2026-12-01';

test('Windows transient handle contention retries only the same atomic replace and stops on persistent errors', () => {
  const waits = [];
  let attempts = 0;
  const occupied = () => { throw Object.assign(new Error('occupied'), { code: 'EPERM' }); };
  replaceTrialSnapshot('next', 'previous', {
    platform: 'win32', pause: ms => waits.push(ms),
    rename(from, to) {
      assert.deepEqual([from, to], ['next', 'previous']);
      if (++attempts < 4) occupied();
    },
  });
  assert.deepEqual(waits, [15, 30, 60]);
  let total = 0;
  assert.throws(() => replaceTrialSnapshot('next', 'previous', {
    platform: 'win32', pause: ms => { total += ms; }, rename: occupied,
  }), /occupied/u);
  assert(total > 0 && total < 2000);
  assert.throws(() => replaceTrialSnapshot('next', 'previous', {
    platform: 'linux', pause: assert.fail, rename: occupied,
  }), /occupied/u);
});
const pack = buildCurriculum();
const profiles = new URL('../../.runtime/course-trial/', import.meta.url);
function aliasFor(t, mode) {
  const alias = 'trial-' + randomInt(100000, 1000000);
  const file = new URL(`${alias}-${mode}.json`, profiles);
  const lock = new URL(`${alias}-${mode}.lock`, profiles);
  assert(!existsSync(file) && !existsSync(lock));
  t.after(() => { for (const path of [file, lock]) if (existsSync(path)) unlinkSync(path); });
  return { alias, file };
}

test('L10: sidecar covers the first week of each level without modifying the catalog or triggering speech', () => {
  const notes = JSON.parse(readFileSync(new URL('../../scripts/content/local-word-notes.json', import.meta.url)));
  const units = new Map(pack.lessons.map(u => [u.id, u]));
  const chapters = pack.tracks.find(t => t.goal === 'DAILY_ENGLISH').chapters;
  assert.equal(chapters.length, 3);
  for (const chapter of chapters) {
    for (const ref of chapter.lessons.slice(0, 7)) {
      for (const w of units.get(ref.id).words) {
        assert.equal(notes[w.headword].length, 2);
        assert(notes[w.headword].every(line => typeof line === 'string' && line.length >= 4));
        assert(!w.audioAssetId);
      }
    }
  }
  assert.equal(Object.keys(notes).length, 105);
  assert.equal(speak('office', { platform: 'linux', run: assert.fail }), 'UNAVAILABLE');
  assert.equal(speak('office; x', { platform: 'win32', run: assert.fail }), 'UNKNOWN');
  assert.equal(speak('office', { platform: 'win32', run: () => ({ status: 2 }) }), 'UNAVAILABLE');
  assert.equal(speak('office', { platform: 'win32', run: (command, args, opts) => {
    assert.equal(command, 'powershell.exe');
    assert(!args.join(' ').includes('office'));
    assert(!args.join(' ').includes('SetOutputToWaveFile'));
    assert.equal(opts.env.COURSE_TRIAL_TERM, 'office');
    assert.equal(opts.env.COURSE_TRIAL_QUIET, 'no');
    return { status: 0, stdout: 'SPOKEN' };
  } }), 'SPOKEN');
});

test('L11: marking checks full sentences and accepts correct order without trusting caller scores', () => {
  const [choice, fill, order] = pack.lessons[0].grammar.questions;
  assert(!grade(choice, 'CHOICE', '{"score":100}').valid);
  assert(grade(fill, 'FILL', ' IS ').correct);
  assert(!grade(fill, 'FILL', 'are').correct);
  assert(!grade(order, 'ORDER', '1 1 1').valid);
  for (const lesson of pack.lessons) {
    const q = lesson.grammar.questions[2];
    const pieces = sentencePieces(q);
    const remaining = [...pieces.scrambled];
    const response = pieces.tokens.map(t => {
      const index = remaining.indexOf(t);
      remaining[index] = null;
      return index + 1;
    }).join(' ');
    assert(grade(q, 'ORDER', response).correct);
    for (const budget of [5, 15, 30, 45]) {
      assert(newTasks(lesson, budget).reduce((sum, t) => sum + t.estimate, 0) <= budget);
    }
  }
  assert(!validDate('2026-02-29'));
});

test('L09: no implicit principal and no filesystem-like account identifiers', async () => {
  for (const id of [undefined, 'real@example.invalid', '../trial-000', 'trial-1', 'trial-000/test']) {
    await assert.rejects(withTrial(id, {}, assert.fail), /合成代号/u);
  }
});

test('L10–13: interrupted repair, private bookmarks, paragraph evidence, receipt replay and preferences survive restart', async t => {
  const { alias, file } = aliasFor(t, 'manual');
  const logs = [];
  const commands = (...lines) => Readable.from([lines.join('\n') + '\n']);
  const collect = line => logs.push(line);
  await withTrial(alias, { level: 'A1', minutes: 15 }, async session => {
    await interactive(session, first, true,
      commands('/word office', '/save office', '/save office', '/alerts off', 'b', '/retry', '/repair', '/quit'), collect);
    assert.equal(session.state.attempts.length, 1);
    assert.equal(session.state.activeRepair, true);
    assert.equal(session.projection.mistakes.get('local.en.gate.grammar').status, 'PENDING_RETRY');
  });
  await withTrial(alias, {}, async session => {
    assert.deepEqual(session.state.saved, ['office']);
    assert.equal(session.state.reminders, false);
    const current = session.task;
    await interactive(session, first, true,
      commands('b', '/errors grammar', '/saved', '/remove office', 'c', '/block 1', 'a', '/retry', '/quit'), collect);
    assert.equal(session.state.attempts.length, 4);
    assert.notEqual(session.state.attempts[0].qid, session.state.attempts[1].qid);
    assert.equal(session.day.done, 3);
    assert.equal(session.projection.mistakes.get('local.en.gate.grammar').status, 'DELAY_VERIFY_D1');
    assert.deepEqual(session.state.saved, []);
    await assert.rejects(session.answer(current, 'c'), /失效/u);
    await assert.rejects(session.start('2026-11-30'), /倒退/u);
    await assert.rejects(session.start('2026-12-02'), /尚未完成/u);
  });
  assert.match(logs.join('\n'), /复数 offices/u);
  assert.match(logs.join('\n'), /答案依据 · block-1/u);
  assert.match(logs.join('\n'), /一间小办公室/u);
  assert(!readFileSync(file, 'utf8').includes('correctOption'));
  const other = aliasFor(t, 'manual');
  await withTrial(other.alias, { level: 'B1', minutes: 5 }, async session => {
    assert.deepEqual(session.state.saved, []);
    assert.equal(session.state.attempts.length, 0);
    assert.equal((await session.start(first)).lesson, 'local.en.shift');
  });
});

test('L09/L14: owner allocation, SM2, D0/D1/D7, reopen and idempotent 14-day candidate replays', async t => {
  for (const minutes of [15, 45]) {
    const { alias } = aliasFor(t, 'simulation');
    const config = { rehearse: true, level: 'A1', minutes };
    const report = await withTrial(alias, config, async session => {
      const result = await rehearse(session, first, 14);
      assert.equal(result.completedDays, 14);
      assert.equal(result.uniqueLessons, 14);
      assert.equal(result.algorithm, 'SM2_Q03_V1');
      assert(result.srs && result.order && result.fill);
      assert(result.maxPlannedMinutes <= minutes);
      assert.equal(result.delayedPassed, 3);
      assert.equal(result.d1, 4);
      assert.equal(result.d7, 3);
      assert.equal(session.history('local.en.gate.grammar').at(-1).date, '2026-12-09');
      assert.equal(session.history('local.en.bus.locate-detail').at(-1).date, '2026-12-12');
      for (const skill of session.projection.mistakes.keys()) {
        const history = session.history(skill);
        const original = history.find(e => !e.correct);
        assert(history.filter(e => e.kind === 'VERIFY').every(e => e.qid !== original.qid));
      }
      return result;
    });
    await withTrial(alias, config, async session => {
      const replay = await rehearse(session, first, 14);
      assert.deepEqual(replay, { ...report, addedAttempts: 0 });
    });
  }
});
