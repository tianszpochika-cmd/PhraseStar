import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledger, normalize, withCalculator } from './local-study-time.mjs';

const cutoff = new Date('2026-12-27T01:00:00.000Z');
const midnight = Date.parse('2026-12-25T16:00:00.000Z');
const day = '2026-12-25';
const samples = (...rows) => ({ version: 1, signals: rows.map(([second, kind], i) => ({
  sequence: i + 1, at: new Date(midnight + second * 1000).toISOString(), kind,
})) });
const session = (start, stop) => samples([start, 'START_FOREGROUND'], [stop, 'STOP']);
function isolated(run) {
  const base = fileURLToPath(new URL('../../.runtime', import.meta.url));
  if (!fs.existsSync(base)) fs.mkdirSync(base, { mode: 0o700 });
  assert(!fs.lstatSync(base).isSymbolicLink());
  const dir = fs.mkdtempSync(path.join(base, 'study-clock-test-'));
  try {
    const file = (name, data) => {
      const location = path.join(dir, name + '.json');
      fs.writeFileSync(location, JSON.stringify(data), { flag: 'wx' });
      return location;
    };
    withCalculator(dir, calculate => run((...args) => ledger(dir, calculate, args, cutoff), file, dir));
  } finally {
    assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(base));
    fs.rmSync(dir, { recursive: true, maxRetries: 3 });
  }
}

test('L15 anonymous schema rejects identity, future time, invalid UTC, extra payload and conflicting sequences', () => {
  const input = session(-1, 2);
  const first = input.signals[0];
  const normalizeSession = value => normalize(value, +cutoff);
  for (const invalid of [{ ...input, subject: 'not-accepted' }, { ...input, version: 2 }, samples(),
    session(86400 * 7, 86400 * 7 + 1), { ...input, signals: [first, { ...first, kind: 'STOP' }] },
    { ...input, signals: [{ ...first, at: '2026-12-25 12:00' }] },
    { ...input, signals: [{ ...first, account: 'test' }] },
    { ...input, signals: [{ ...first, kind: 'CREDIT' }] }]) assert.throws(() => normalizeSession(invalid));
  assert.deepEqual(normalizeSession({ ...input, signals: [input.signals[1], first, first] }), input);
});

test('L15 import validates before storing; no counting across loss of focus, pause, sleep or unconfirmed tails', () => {
  isolated((run, write, dir) => {
    const good = write('first', samples([1, 'START_FOREGROUND'], [4, 'BLUR'], [93, 'PAUSE'],
      [94, 'FOCUS'], [200, 'RESUME'], [204, 'HEARTBEAT']));
    const bad = write('second', session(0, 16));
    assert.throws(() => run('import', good, bad), /15 seconds/);
    assert(!fs.readdirSync(dir).some(name => name.startsWith('session-')));
    assert.equal(run('import', good).added, 1);
    assert.equal(run('show', '2026-12-26').day.studyMillis, 7000);
    assert.throws(() => run('seal', '2026-12-27'), /closed/);
    assert.throws(() => run('show', '2026-02-31'), /Invalid/);
  });
});

test('L16 and L30 dedupe, Shanghai midnight, weekly roll-up, append-only correction, replay and integrity', () => {
  isolated((run, write, dir) => {
    const first = write('first', session(-6, 4));
    const second = write('second', session(-3, 8));
    const imported = run('import', first, second, first);
    assert.equal(imported.added, 2);
    assert.equal(imported.repeated, 1);
    assert.equal(run('import', first, second).added, 0);
    const report = run('show', day);
    assert.equal(report.week.length, 7);
    assert.equal(report.week[0].day, '2026-12-21');
    assert.equal(report.day.studyMillis, 6000);
    assert.equal(report.week[5].studyMillis, 8000);
    assert.equal(report.totalMillis, 14000);
    assert.equal(report.activeDays, 2);
    assert.equal(report.day.returnD1, true);
    assert.equal(report.day.returnD7, null);
    assert.equal(report.assignmentCompletion, null);
    const original = run('seal', day);
    assert.equal(original.revision, 1);
    assert.throws(() => run('seal', day), /already/);
    const late = run('import', write('late', session(-10, -4))).newSessions[0];
    const frozen = run('show', day);
    assert.equal(frozen.day.studyMillis, 6000);
    assert.equal(frozen.day.pendingDifference, true);
    const revision = run('correct', day, '1');
    assert.equal(revision.daily.studyMillis, 10000);
    assert.throws(() => run('correct', day, '1'), /stale/);
    assert.throws(() => run('correct', day, '2'), /No correction/);
    const third = run('correct', day, '2', '--exclude=' + late);
    assert.equal(third.daily.studyMillis, 6000);
    assert.equal(run('show', day).day.pendingDifference, false);
    assert.equal(run('correct', day, '3', '--include=' + late).daily.studyMillis, 10000);
    assert.equal(run('replay', day, '1').checksum, original.checksum);
    assert.equal(run('replay', day).replayed, 4);
    assert.equal(run('show', day).totalMillis, 18000);
    const old = path.join(dir, day + '.v1.json');
    const data = JSON.parse(fs.readFileSync(old, 'utf8'));
    data.daily.studyMillis++;
    fs.writeFileSync(old, JSON.stringify(data));
    assert.throws(() => run('replay', day), /Broken/);
  });
});
