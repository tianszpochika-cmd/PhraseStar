import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('fixture audit checks the entire Git index even when the path list exceeds 1 MiB', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'p1r-audit-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = 'scripts/fixtures/p1r-fixtures.mjs';
  for (const file of [script, 'apps/miniapp-wechat']) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    cpSync(file, path.join(cwd, file), { recursive: true });
  }
  const git = (args, input) => execFileSync('git', args, { cwd, encoding: 'utf8', input });
  const audit = () => spawnSync(process.execPath, [script, 'audit'], { cwd, encoding: 'utf8' });
  git(['init', '--quiet']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test',
    '-c', 'commit.gpgSign=false', 'commit', '--quiet', '--allow-empty', '-m', 'fixture']);
  const blob = git(['hash-object', '-w', '--stdin'], '').trim();
  const paths = Array.from({ length: 6000 }, (_, i) => `a/${'x'.repeat(175)}-${i}.md`);
  assert.ok(Buffer.byteLength(paths.join('\0')) > 1024 * 1024);
  const add = (names) => git(['update-index', '-z', '--index-info'],
    names.map((name) => `100644 ${blob}\t${name}\0`).join(''));
  add(paths);
  const clean = audit();
  assert.equal(clean.status, 0, clean.stderr);
  add(['z/测试/target/stale.class']);
  const dirty = audit();
  assert.equal(dirty.status, 1);
  assert.match(dirty.stderr, /tracked generated artifacts remain: z\/测试\/target\/stale\.class/);
});
