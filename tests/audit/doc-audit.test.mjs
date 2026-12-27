import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLinkResolver, hasLines, matchesArchiveRecord } from '../../scripts/audit/doc-link-history.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const at = name => path.resolve(root, name);
const review = at('artifacts/review-2026-10-02/second-round-review.md');
const first = at('artifacts/review-2026-10-02/development-entry-review.md');
const old = 'C:/Users/Administrator/Desktop/my/cloudstudy/';
const report = at('evidence/redesign/2026-10-07/R1-001-current-source/README.md');
const registered = 'existing-tests.log';

test('line ranges validate both boundaries and count terminal LF and CRLF consistently', () => {
  for (const text of ['1\n2\n', '1\r\n2\r\n', '1\n2']) {
    const bytes = Buffer.from(text);
    assert.ok(hasLines(bytes, 1, 2));
    for (const [start, end] of [[0, 1], [2, 1], [2, 3], [1, Infinity]]) assert.ok(!hasLines(bytes, start, end));
  }
  assert.ok(!hasLines(Buffer.alloc(0), 1));
  assert.ok(!hasLines(Buffer.from([0, 1]), 1));
});

test('CLI retains exact paths, detects missing files, directories and unavailable history without a checkout', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-audit-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, 'artifacts'));
  fs.mkdirSync(path.join(cwd, 'folder.md'));
  fs.writeFileSync(path.join(cwd, 'notes.txt'), 'one\r\ntwo\r\n');
  const exact = process.platform !== 'win32';
  if (exact) fs.writeFileSync(path.join(cwd, 'literal:90'), 'one');
  fs.writeFileSync(path.join(cwd, 'README.md'), [
    '[ok](notes.txt:2)', '[missing](gone.txt:2)', '[too far](notes.txt:3)', '[zero](notes.txt:0)',
    '[directory](folder.md)', '[no alias](C:/unrelated/cloudstudy/notes.txt:1)', exact ? '[literal](literal:90)' : '',
  ].join('\n'));
  fs.writeFileSync(path.join(cwd, 'artifacts/review.md'), '[missing](missing.log)');
  const result = spawnSync(process.execPath, [at('scripts/audit/doc-audit.mjs'), '--json'], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.internalLinks, exact ? 8 : 7);
  assert.deepEqual(summary.resolvedByKind, { line: 1 });
  assert.equal(summary.deadLinks, 7);
  assert.equal(summary.unverifiedLinks, 6);
  assert.deepEqual(summary.failuresByReason, {
    'missing-file': 1, 'line-out-of-range': 2, 'expected-file': 1, 'unverified-absolute-path': 1, 'git-history-unavailable': 1,
  });
});

test('a valid location proof alone never passes the literal link gate', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-audit-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'README.md'), '[line](source.txt:1)');
  fs.writeFileSync(path.join(cwd, 'source.txt'), 'first');
  const result = spawnSync(process.execPath, [at('scripts/audit/doc-audit.mjs'), '--json'], { cwd, encoding:'utf8' });
  const summary = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  assert.equal(summary.ok, false);
  assert.equal(summary.unverifiedLinks, 0);
  assert.equal(summary.deadLinks, 1);
});

test('known old root must be cited by the unchanged source and match the reviewed digest', () => {
  const resolve = createLinkResolver(root);
  const found = resolve(review, old + 'requirements/feature-matrix.md:277');
  assert.equal(found.kind, 'former-root');
  assert.equal(found.proof, 'recorded-sha256');
  assert.equal(found.digest, '0c2feaf86d0c6fc6391c6acd22eea52b614f09670f33bb8b6221b0fd1c6d8fc8');
  assert.equal(resolve(first, old + 'requirements/feature-matrix.md:277').reason, 'unverified-absolute-path');
  assert.equal(resolve(review, old + 'requirements/feature-matrix.md:1').reason, 'source-not-frozen');
  assert.equal(resolve(review, old + '../README.md:1').reason, 'outside-repository');
  assert.equal(resolve(review, old + 'docs/06-design/v2-980plus/redesign/business-chains.md:176').reason, 'review-snapshot-unavailable');
  assert.equal(resolve(first, '../../docs/06-design/v2-980plus/redesign/dev-plan-R1.md:368').reason, 'line-out-of-range');
});

test('a deleted target needs its exact archived source tree and a valid line range', () => {
  const resolve = createLinkResolver(root);
  const file = at('evidence/redesign/2026-10-07/orchestrator-review/preflight.md');
  const found = resolve(file, '../../../../docs/06-design/v2-980plus/redesign/recovery-20261007/recovery-report.md', 'L34-L45');
  assert.equal(found.kind, 'historical-file');
  assert.equal(found.proof, 'same-tree');
  assert.deepEqual([found.start, found.end], [34, 45]);
  assert.match(found.revision, /^[a-f0-9]{40}$/);
  assert.match(found.digest, /^[a-f0-9]{64}$/);
});

test('registered log requires the original size and binary SHA-256 and unlisted logs stay missing', () => {
  const data = Buffer.from([13, 10, 0, 255]);
  const record = { size: data.length, digest: createHash('sha256').update(data).digest('hex') };
  assert.equal(matchesArchiveRecord(data, record), true);
  assert.equal(matchesArchiveRecord(data, { ...record, size: 1 }), false);
  assert.equal(matchesArchiveRecord(Buffer.from([13, 10, 0, 254]), record), false);
  const resolve = createLinkResolver(root);
  const found = resolve(report, registered);
  assert.equal(found.kind, 'indexed-log');
  assert.equal(found.revision, 'b714ef84fa7b395b8b74d5dcd3d2ed699962277b');
  const unlisted = at('evidence/p1r/m3/P1R-M3-008/redesign/R1-001/reviewer-2/review.md');
  assert.equal(resolve(unlisted, 'unit-rerun.log').reason, 'log-not-in-archive');
});

// Simulate changes at the read boundary. Never write or stage a historical file.
test('changed source or changed official index cannot authorize fallback', t => {
  const read = fs.readFileSync;
  let changed = report;
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === changed ? Buffer.from('modified') : read(file, ...args));
  assert.equal(createLinkResolver(root)(report, registered).reason, 'source-not-frozen');
  changed = at('docs/takeover/ARCHIVED-LOGS-20261212.md');
  assert.equal(createLinkResolver(root)(report, registered).reason, 'archive-index-unverified');
  changed = at('artifacts/review-2026-10-02/reviewed-sources.json');
  assert.equal(createLinkResolver(root)(review, old + 'requirements/feature-matrix.md:277').reason, 'review-index-unverified');
});

test('historical lines cannot rescue a current file that was truncated or removed locally', t => {
  const read = fs.readFileSync;
  const stat = fs.lstatSync;
  const file = at('config/local-ports.json');
  const link = '../../config/local-ports.json:26';
  t.mock.method(fs, 'readFileSync', (p, ...args) => p === file ? Buffer.from('one\n') : read(p, ...args));
  assert.equal(createLinkResolver(root)(first, link).reason, 'line-out-of-range');
  t.mock.method(fs, 'lstatSync', (p, ...args) => p === file ? undefined : stat(p, ...args));
  assert.equal(createLinkResolver(root)(first, link).reason, 'missing-worktree-file');
});
