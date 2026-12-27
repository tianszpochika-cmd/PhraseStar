// Offline timing exercise only. All imported anonymous sessions belong to one local sample.
// No HTTP, database, user identifier, course completion or production reporting path.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { root, safeDirectory, secureLocalDirectory } from './windows/local.mjs';

const runtime = path.join(root, '.runtime');
const source = path.join(root, 'services/analytics-service/src');
const entry = 'com.englishflow.analytics.domain.LocalStudyTime';
const limit = 4 * 1024 * 1024;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId = id => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id);
const kinds = new Set(['START_FOREGROUND', 'HEARTBEAT', 'PAUSE', 'RESUME', 'BLUR', 'FOCUS', 'STOP']);
const dateLabel = instant => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(instant);
const usage = [
  'node scripts/dev/local-study-time.mjs import <session.json> [...]',
  '  show [YYYY-MM-DD]                        current daily and Monday-to-Sunday ledger',
  '  seal YYYY-MM-DD                          first closed-day snapshot',
  '  correct YYYY-MM-DD <expected-version> [--exclude=<session-hash> | --include=<session-hash>]',
  '  replay YYYY-MM-DD [version]              verify and replay saved facts',
].join('\n');

class Invalid extends Error {}
function requireThat(ok, message) {
  if (!ok) throw new Invalid(message);
}
function exactFields(row, expected) {
  return !!row && typeof row === 'object' && !Array.isArray(row)
    && Object.keys(row).length === expected.length && expected.every(name => Object.hasOwn(row, name));
}
function iso(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function load(file) {
  const info = fs.lstatSync(file);
  requireThat(info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= limit, 'Invalid local file or size');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file))); }
  catch { throw new Invalid('Invalid UTF-8 JSON'); }
}

export function normalize(input, clock) {
  requireThat(exactFields(input, ['version', 'signals']) && input.version === 1 && Array.isArray(input.signals)
    && input.signals.length && input.signals.length <= 50_000, 'Expected a version 1 anonymous session');
  const rows = new Map();
  for (const item of input.signals) {
    requireThat(exactFields(item, ['sequence', 'at', 'kind']) && Number.isSafeInteger(item.sequence)
      && item.sequence > 0 && iso(item.at) && Date.parse(item.at) <= clock && kinds.has(item.kind), 'Invalid signal');
    const { sequence, at, kind } = item;
    const prior = rows.get(sequence);
    requireThat(!prior || (prior.at === at && prior.kind === kind), 'Conflicting sequence');
    rows.set(sequence, { sequence, at, kind });
  }
  const signals = [...rows.values()].sort((a, b) => a.sequence - b.sequence);
  const normalized = { version: 1, signals };
  requireThat(Buffer.byteLength(JSON.stringify(normalized)) + 1 <= limit, 'Session too large');
  return normalized;
}

function append(file, row) {
  const part = path.join(path.dirname(file), randomUUID() + '.part');
  const fd = fs.openSync(part, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(row) + '\n');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    // A concurrent writer cannot replace a sealed revision.
    fs.linkSync(part, file);
  } finally { fs.unlinkSync(part); }
}

export function withCalculator(directory, action) {
  const classes = fs.mkdtempSync(path.join(directory, 'classes-'));
  try {
    const build = spawnSync('javac', ['--release', '25', '-encoding', 'UTF-8', '-proc:none', '-d', classes,
      '--source-path', path.join(source, 'main/java'),
      path.join(source, 'test/java', entry.replaceAll('.', '/') + '.java')],
      { windowsHide: true, stdio: 'ignore', timeout: 90_000 });
    requireThat(build.status === 0, 'Study calculator compilation failed. Use JDK 25.');
    return action((day, at, sessions) => {
      const text = sessions.map(session => session.signals.map(({ sequence, at, kind }) =>
        [sequence, at, kind].join('\t') + '\n').join('') + '\n').join('');
      const result = spawnSync('java', ['-cp', classes, entry, day, at],
        { windowsHide: true, input: text, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
      requireThat(result.status === 0, 'Incomplete timeline, invalid ordering, or active confirmation gap over 15 seconds');
      return JSON.parse(result.stdout);
    });
  } finally {
    if (path.dirname(fs.realpathSync(classes)) === fs.realpathSync(directory)
      && path.basename(classes).startsWith('classes-')) fs.rmSync(classes, { recursive: true, maxRetries: 3 });
  }
}

export function ledger(directory, calculate, [command, ...args], now = new Date()) {
  const at = now.toISOString();
  const today = dateLabel(now);
  const entries = fs.readdirSync(directory);
  const ids = entries.filter(name => /^session-[0-9a-f]{64}\.json$/.test(name)).map(name => name.slice(8, -5)).sort();
  const sessions = new Map();
  let size = 0;
  function read(id) {
    requireThat(validId(id), 'Invalid session reference');
    if (!sessions.has(id)) {
      const data = normalize(load(path.join(directory, 'session-' + id + '.json')), +now);
      requireThat(digest(data) === id, 'Session digest mismatch');
      sessions.set(id, data);
      size += Buffer.byteLength(JSON.stringify(data));
      requireThat(size <= 32 * 1024 * 1024, 'Local dataset exceeds 32 MiB');
    }
    return sessions.get(id);
  }
  if (command === 'import') {
    requireThat(args.length > 0 && args.length <= 100, usage);
    const additions = new Map();
    ids.forEach(read);
    for (const filename of args) {
      requireThat(!/^(\\\\|\/\/)/.test(filename) && path.extname(filename).toLowerCase() === '.json',
        'Local session .json required');
      const session = normalize(load(filename), +now);
      const id = digest(session);
      if (!sessions.has(id) && !additions.has(id)) {
        size += Buffer.byteLength(JSON.stringify(session));
        requireThat(size <= 32 * 1024 * 1024, 'Local dataset exceeds 32 MiB');
        additions.set(id, session);
      }
    }
    // Validate every session with the shared domain logic before accepting the first new file.
    if (additions.size) calculate(today, at, [...additions.values()]);
    for (const [id, session] of additions) append(path.join(directory, 'session-' + id + '.json'), session);
    return { added: additions.size, repeated: args.length - additions.size, newSessions: [...additions.keys()] };
  }

  const day = args[0] ?? (command === 'show' ? today : '');
  requireThat(/^\d{4}-\d\d-\d\d$/.test(day) && iso(day + 'T00:00:00.000Z') && day <= today, 'Invalid or future day');
  const revisionPath = (date, number) => path.join(directory, date + '.v' + number + '.json');
  function history(date) {
    const count = entries.filter(item => item.startsWith(date + '.v') && item.endsWith('.json')).length;
    const versions = [];
    for (let number = 1; number <= count; number++) {
      const { checksum, ...row } = load(revisionPath(date, number));
      requireThat(row.day === date && row.revision === number && row.format === 1 &&
        row.previous === (versions.at(-1)?.checksum ?? null) && iso(row.at) && Date.parse(row.at) <= +now &&
        row.at >= (versions.at(-1)?.at ?? '') && row.daily?.day === date && row.daily.closed === true &&
        Array.isArray(row.sources) && Array.isArray(row.excluded) && digest(row) === checksum,
      'Broken revision chain');
      const referenced = [...row.sources, ...row.excluded];
      requireThat(referenced.every(id => validId(id) && ids.includes(id)) &&
        new Set(referenced).size === referenced.length, 'Missing or duplicate source reference');
      versions.push({ ...row, checksum });
    }
    return versions;
  }

  const versions = history(day);
  const previous = versions.at(-1);
  if (command === 'replay') {
    requireThat(args.length <= 2 && (!args[1] || /^[1-9]\d*$/.test(args[1])), usage);
    const row = versions[(args[1] ? Number(args[1]) : versions.length) - 1];
    requireThat(row, 'Unknown revision');
    const daily = calculate(day, row.at, row.sources.map(read)).find(r => r.day === day);
    requireThat(isDeepStrictEqual(daily, row.daily), 'Replay result changed');
    return { replayed: row.revision, at: row.at, checksum: row.checksum, daily };
  }

  if (command === 'show') {
    requireThat(args.length <= 1, usage);
    const allDays = calculate(day, at, ids.map(read));
    const week = allDays.map(live => {
      if (live.day > today) return { day: live.day, closed: false, studyMillis: null, active: null, pendingDifference: false };
      const saved = history(live.day).at(-1);
      const fresh = saved?.excluded.length
        ? calculate(live.day, at, ids.filter(id => !saved.excluded.includes(id)).map(read)).find(r => r.day === live.day)
        : live;
      return { ...(saved?.daily ?? live), revision: saved?.revision ?? null, asOf: saved?.at ?? at,
        pendingDifference: Boolean(saved && !isDeepStrictEqual(fresh, saved.daily)) };
    });
    return { day: week.find(row => row.day === day), week, activeDays: week.filter(row => row.active).length,
      totalMillis: week.reduce((sum, row) => sum + (row.studyMillis ?? 0), 0), assignmentCompletion: null };
  }

  requireThat(day < today, 'Only a closed Beijing day can be sealed');
  const excluded = previous?.excluded.slice() ?? [];
  let reason = previous ? 'RECOMPUTE' : 'INITIAL';
  if (command === 'seal') {
    requireThat(args.length === 1 && !previous, 'Day already sealed or unexpected arguments');
  } else {
    requireThat(command === 'correct' && [2, 3].includes(args.length) && /^[1-9]\d*$/.test(args[1]), usage);
    requireThat(previous && previous.revision === +args[1], 'Expected revision is stale');
    if (args.length === 3) {
      const match = /^--(exclude|include)=([0-9a-f]{64})$/.exec(args[2]);
      requireThat(match, usage);
      if (match[1] === 'exclude') {
        requireThat(previous.sources.includes(match[2]), 'Expected a source of this revision');
        excluded.push(match[2]);
        reason = 'EXCLUDE_SESSION';
      } else {
        requireThat(excluded.includes(match[2]), 'Expected an excluded source');
        excluded.splice(excluded.indexOf(match[2]), 1);
        reason = 'INCLUDE_SESSION';
      }
    }
  }
  const sources = ids.filter(id => !excluded.includes(id));
  const daily = calculate(day, at, sources.map(read)).find(row => row.day === day);
  requireThat(daily?.closed && (previous || daily.active), 'No confirmed study for this day');
  requireThat(!isDeepStrictEqual(daily, previous?.daily), 'No correction to append');
  const row = { format: 1, day, at, revision: versions.length + 1, previous: previous?.checksum ?? null,
    reason, sources, excluded, daily };
  const checksum = digest(row);
  append(revisionPath(day, row.revision), { ...row, checksum });
  return { day, revision: row.revision, reason: row.reason, daily, checksum };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (!args.length || args[0] === '--help') console.log(usage);
  else try {
    const directory = path.join(runtime, 'local-study-time');
    if (!fs.existsSync(runtime)) fs.mkdirSync(runtime, { mode: 0o700 });
    safeDirectory(runtime);
    if (!fs.existsSync(directory)) fs.mkdirSync(directory, { mode: 0o700 });
    secureLocalDirectory(directory);
    const result = withCalculator(directory, calculate => ledger(directory, calculate, args));
    console.log(JSON.stringify({ scope: 'LOCAL_ANONYMOUS_SINGLE_LEARNER', zone: 'Asia/Shanghai', ...result }));
  } catch (error) {
    console.error(error instanceof Invalid ? error.message : 'Local study file unavailable, concurrent write, or invalid fixture');
    process.exitCode = 1;
  }
}
