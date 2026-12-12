import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkOverrides } from '../../scripts/dev/check-overrides.mjs';

test('version selectors and parent overrides are distinguished from global pins', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'p1r-pins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = [
    'overrides:',
    "  'item@>=2.0.0 <3.0.0': 2.1.7",
    "  '@scope/core@3.4.21': 3.5.45",
    "  '@scope/tools>ws': 8.23.2",
    '  global: 1.2.3',
  ].join('\n');
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), workspace);
  const lock = [workspace, 'packages:', '  item@2.1.7:', '  item@5.0.12:',
    "  '@scope/core@3.5.45':", '  ws@8.23.2:', '  global@1.2.3:'].join('\n');
  const check = (text) => {
    writeFileSync(path.join(root, 'pnpm-lock.yaml'), text);
    return checkOverrides(root);
  };
  const report = check(lock);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.checks.map((entry) => entry.target), ['item', '@scope/core', 'ws', 'global']);
  assert.equal(check(lock.replace('item@2.1.7:', 'item@2.1.6:')).result, 'FAIL');
  assert.equal(check(lock + '\n  global@1.2.2:').result, 'FAIL');
  assert.equal(check(lock.replace('>ws\': 8.23.2', '>ws\': 8.23.1')).result, 'FAIL');
});
