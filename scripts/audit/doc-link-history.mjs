// docs/README.md preserves dated reviews verbatim. Only frozen references can
// use a historical tree. A matching path in some unrelated commit is not proof.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ARCHIVE = 'c635925cb33d137f80dec3b90bb6624e0299a39a';
const LOG_TREE = '9588e6ef59f5df44fcd8c3ffd2830e4a1c66cbc6';
// The frozen index names this commit by its id from before the history was slimmed.
const RECORDED_LOG_TREE = 'b714ef84fa7b395b8b74d5dcd3d2ed699962277b';
const INDEX = 'docs/takeover/ARCHIVED-LOGS-20261212.md';
const REVIEW = 'artifacts/review-2026-10-02/';
const OLD_ROOT = 'C:/Users/Administrator/Desktop/my/cloudstudy/';
const REVIEW_HEAD = '3d11be3337accd32afbdbe13a218bca38c786043';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = (reason, info = {}) => ({ ...info, reason });
const gitPath = (root, absolute) => path.relative(root, absolute).split(path.sep).join('/');
const inside = name => name && !path.isAbsolute(name) && !/^(?:\.\.\/|\.\.$)/.test(name);

// A terminal newline does not create an extra addressable line.
export function hasLines(bytes, start, end = start) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start ||
      !bytes?.length || bytes.includes(0)) return false;
  let count = bytes.at(-1) === 10 ? 0 : 1;
  for (const byte of bytes) if (byte === 10) count++;
  return end <= count;
}

export function matchesArchiveRecord(bytes, record) {
  return !!bytes && bytes.length === record?.size && sha256(bytes) === record.digest;
}

function history(root) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete env[key];
  const git = (...args) => {
    const result = spawnSync('git', ['--literal-pathspecs', ...args], {
      cwd: root, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env,
    });
    return result.status === 0 ? result.stdout : null;
  };
  const top = git('rev-parse', '--show-toplevel')?.toString().trim();
  if (!top || path.relative(root, top) || !git('merge-base', '--is-ancestor', ARCHIVE, 'HEAD')) return null;
  const cache = new Map();
  function memo(key, read) {
    if (!cache.has(key)) cache.set(key, read());
    return cache.get(key);
  }
  function entry(rev, name) {
    return memo('entry:' + rev + ':' + name, () => {
      const row = git('ls-tree', '-z', rev, '--', name);
      if (!row) return null;
      if (row.length === 0) return 'absent';
      const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/u.exec(row.toString());
      return match && match[2] === name ? match[1] : null;
    });
  }
  function blob(rev, name) {
    const id = entry(rev, name);
    return !id || id === 'absent' ? null : memo(id, () => git('cat-file', 'blob', id));
  }
  function frozen(name) {
    return memo('frozen:' + name, () => {
      const original = blob(ARCHIVE, name);
      const file = path.join(root, name);
      if (!original || entry('HEAD', name) !== entry(ARCHIVE, name) ||
          !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() || !original.equals(fs.readFileSync(file))) return null;
      return original;
    });
  }
  function sourceRevision(source) {
    return memo('revision:' + source, () => {
      if (!frozen(source)) return null;
      const revision = git('log', '-1', '--format=%H', ARCHIVE, '--', source)?.toString().trim();
      return /^[a-f0-9]{40}$/.test(revision) && entry(revision, source) === entry(ARCHIVE, source) ? revision : null;
    });
  }
  function archivedLog(name, revision) {
    const index = frozen(INDEX);
    if (!index || !index.includes(RECORDED_LOG_TREE)) return fail('archive-index-unverified');
    const rows = [...index.toString().matchAll(/^\| `([^`]+)` \| (\d+) \| `([a-f0-9]{64})` \|$/gm)]
      .filter(row => row[1] === name);
    if (rows.length !== 1) return fail('log-not-in-archive');
    const id = entry(LOG_TREE, name);
    if (!id || id === 'absent' || id !== entry(revision, name)) return fail('log-tree-mismatch');
    const record = { size: Number(rows[0][2]), digest: rows[0][3] };
    // Only registered objects enter the length/hash calculation. Never decode,
    // print, retain or restore their contents.
    const valid = memo('digest:' + name, () => {
      const bytes = git('cat-file', 'blob', id);
      try { return matchesArchiveRecord(bytes, record); }
      finally { bytes?.fill(0); }
    });
    return valid ? { kind: 'indexed-log', revision: LOG_TREE, ...record } : fail('log-digest-mismatch');
  }
  function reviewRecord(source, name) {
    if (!source.startsWith(REVIEW)) return {};
    const second = source === REVIEW + 'second-round-review.md';
    if (!second && source !== REVIEW + 'development-entry-review.md') return {};
    const manifest = frozen(REVIEW + (second ? 'reviewed-sources.json' : 'r1-detailed-planning/file-snapshot.json'));
    if (!manifest) return fail('review-index-unverified');
    const snapshot = JSON.parse(manifest.toString());
    const record = (second ? snapshot.sources : snapshot.files).find(row => row.path === name);
    return { digest: record?.sha256, size: record?.bytes };
  }
  return { entry, blob, archivedLog, frozen, sourceRevision, reviewRecord };
}

// Invoked only after checking the exact, decoded link as written.
export function createLinkResolver(root) {
  let repo;
  return function resolve(sourceFile, clean, fragment, raw = clean + (fragment ? '#' + fragment : '')) {
    const source = gitPath(root, sourceFile);
    const migrated = clean.startsWith(OLD_ROOT);
    const colon = /:(\d+)$/.exec(clean);
    const range = /^L(\d+)(?:-L(\d+))?$/.exec(fragment ?? '');
    const frozen = /^(?:evidence|artifacts)\//.test(source);
    if (migrated && (source !== REVIEW + 'second-round-review.md' || !colon)) return fail('unverified-absolute-path');
    if (!migrated && (path.win32.isAbsolute(clean) || path.posix.isAbsolute(clean))) return fail('unverified-absolute-path');
    const relative = clean.slice(migrated ? OLD_ROOT.length : 0, colon?.index);
    const file = path.resolve(migrated ? root : path.dirname(sourceFile), relative);
    const name = gitPath(root, file);
    if (!inside(name) || (migrated && name !== relative)) return fail('outside-repository');
    const start = Number(colon?.[1] ?? range?.[1] ?? 1);
    const end = Number(range?.[2] ?? start);
    const info = { path: name, ...(colon || range ? { start, end } : {}), ...(migrated ? { migrated } : {}) };
    const current = fs.lstatSync(file, { throwIfNoEntry: false });
    if (current && (!current.isFile() || name !== gitPath(fs.realpathSync(root), fs.realpathSync(file)))) return fail('not-local-file', info);
    const log = /\.log$/i.test(name);
    if (log && (colon || fragment || current)) return fail('unverified-log-reference', info);
    const bytes = current && colon ? fs.readFileSync(file) : null;
    if (current && !hasLines(bytes, start, end)) return fail('line-out-of-range', info);
    if (!frozen) return current ? { kind: 'line', ...info } : fail('missing-file', info);
    if (repo === undefined) repo = history(root);
    if (!repo) return fail('git-history-unavailable', info);
    const revision = repo.sourceRevision(source);
    if (!revision || !repo.frozen(source).includes('](' + raw + ')')) return fail('source-not-frozen', info);
    if (!current && repo.entry('HEAD', name) !== 'absent') return fail('missing-worktree-file', info);
    if (log) return { ...info, ...repo.archivedLog(name, revision) };
    if (!current && !name.startsWith('docs/') && name !== 'apps/official-site/tests/browser/website-runtime.cjs') {
      return fail('not-archived', info);
    }
    const record = repo.reviewRecord(source, name);
    if (record.reason) return fail(record.reason, info);
    const candidates = [revision];
    if (source.startsWith(REVIEW) && record.digest) candidates.push(REVIEW_HEAD);
    for (const rev of candidates) {
      const original = repo.blob(rev, name);
      if (!original || (record.size !== undefined && record.size !== original.length) ||
          (record.digest && record.digest !== sha256(original))) continue;
      if ((colon || range) && !hasLines(original, start, end)) return fail('historical-line-out-of-range', info);
      const comparison = current ? {
        currentMatches: original.equals(bytes),
        currentLineMatches: original.toString().split(/\r?\n/)[start - 1] === bytes.toString().split(/\r?\n/)[start - 1],
      } : {};
      return { ...info, kind: migrated ? 'former-root' : current ? 'line' : 'historical-file',
        revision: rev, digest: sha256(original), size: original.length,
        proof: record.digest ? 'recorded-sha256' : 'same-tree', ...comparison };
    }
    return fail(record.digest ? 'review-snapshot-unavailable' : 'missing-historical-file', info);
  };
}
