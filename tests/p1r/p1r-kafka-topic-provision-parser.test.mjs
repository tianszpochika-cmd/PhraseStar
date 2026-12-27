import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(root, 'scripts/runtime/provision-kafka-topics.mjs');
const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'kafka-topic-parser-'));
const sentinelContainer = 'ci-parser-no-broker';

// spawnSync('docker') on Windows resolves docker.exe before a docker.cmd shim.
// Intercept only in the child running the real CLI, before it imports spawnSync.
// The test child has an empty PATH directory as a second barrier against external commands.
const preload = path.join(bin, 'fake-broker.mjs');
fs.writeFileSync(preload, [
  "import fs from 'node:fs';",
  "import childProcess from 'node:child_process';",
  "import { syncBuiltinESMExports } from 'node:module';",
  'childProcess.spawnSync = (command, args) => {',
  "  if (command !== 'docker') throw new Error('unexpected executable');",
  "  fs.appendFileSync(process.env.FAKE_DOCKER_CALLS, JSON.stringify(args) + '\\n');",
  "  return { status: 1, stdout: '', stderr: 'fake-docker: broker unavailable\\n' };",
  '};',
  'syncBuiltinESMExports();',
  '',
].join('\n'));

test.after(() => {
  fs.rmSync(bin, { recursive: true, force: true });
});

function run(args) {
  const log = path.join(bin, `calls-${process.pid}-${Math.random().toString(16).slice(2)}.log`);
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, script, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 20000,
    killSignal: 'SIGKILL',
    windowsHide: true,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(path|node_options)$/i.test(key))),
      PATH: bin,
      FAKE_DOCKER_CALLS: log,
      KAFKA_CONTAINER: sentinelContainer,
      DOCKER_HOST: `unix://${path.join(bin, 'no-docker.sock')}`,
    },
  });
  const calls = fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    : [];
  const stdout = result.stdout ?? '';
  const json = stdout.trim().startsWith('{') ? JSON.parse(stdout) : null;
  return { status: result.status, stdout, stderr: result.stderr ?? '', calls, json, error: result.error ?? null };
}

function assertFakeBroker(calls) {
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call[0], 'exec');
    assert.equal(call[1], sentinelContainer);
    assert.equal(call.includes('yuxuexing-local-kafka-1'), false);
  }
}

test('a leading pnpm separator stays plan-only and matches the direct plan cli', () => {
  const direct = run([]);
  const separated = run(['--']);
  assert.equal(direct.error, null);
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(separated.status, 0, separated.stderr);
  assert.equal(direct.json.mode, 'plan');
  assert.equal(direct.json.result, 'PLAN');
  assert.equal(direct.json.container, sentinelContainer);
  assert.ok(direct.json.created > 0);
  assert.deepEqual(separated.json, direct.json);
  assert.equal(separated.calls.length, direct.calls.length);
  assert.deepEqual(separated.calls, direct.calls);
  assertFakeBroker(direct.calls);
  assert.ok(direct.calls.every((call) => call.join(' ').includes('--describe')));
  assert.ok(direct.calls.every((call) => !call.join(' ').includes('--create')));
  assert.doesNotMatch(direct.stderr, /unsupported argument/);
  assert.doesNotMatch(separated.stderr, /unsupported argument/);
});

test('pnpm separator still applies and matches the direct apply cli', () => {
  const direct = run(['--apply']);
  const separated = run(['--', '--apply']);
  assert.equal(direct.status, 1, direct.stderr);
  assert.equal(separated.status, 1, separated.stderr);
  assert.equal(direct.json.mode, 'apply');
  assert.equal(direct.json.result, 'FAIL');
  assert.equal(separated.json.mode, 'apply');
  assert.ok(direct.json.checks.errors.length > 0);
  assert.match(direct.json.checks.errors[0], /create failed/);
  assert.deepEqual(separated.json, direct.json);
  assert.equal(separated.calls.length, direct.calls.length);
  assert.deepEqual(separated.calls, direct.calls);
  assert.ok(direct.calls.length > direct.json.declaredTopics);
  assertFakeBroker(direct.calls);
  assert.ok(direct.calls.some((call) => call.join(' ').includes('--create')));
  assert.doesNotMatch(direct.stderr, /unsupported argument/);
  assert.doesNotMatch(separated.stderr, /unsupported argument\(s\): --/);
});

test('unknown flags are denied before any broker command', () => {
  const cases = [
    ['--bogus'],
    ['--', '--bogus'],
    ['--', '--', '--apply'],
    ['--apply', '--extra'],
    ['--', '--apply', '--extra'],
    ['--apply', '--'],
  ];
  for (const args of cases) {
    const result = run(args);
    assert.equal(result.status, 2, `${args.join(' ')} -> ${result.stderr}`);
    assert.match(result.stderr, /unsupported argument\(s\):/);
    assert.equal(result.calls.length, 0, args.join(' '));
    assert.equal(result.json, null, args.join(' '));
  }
});
