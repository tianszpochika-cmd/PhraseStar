import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { once } from 'node:events';
import {
  checkCertificateDates, infra, local, modelCommandTimeout, readJson, root, secureLocalDirectory, startedHere,
  stopOwned, validateCompose, validateContainer, verifyPorts,
} from './local.mjs';
import { backupDirectory, requireOwners } from './mysql.mjs';

const registry = readJson(path.resolve(root, infra.portSource));
const testWindows = process.platform === 'win32' ? test : test.skip;

test('only cold model commands wait for a full large-file read plus worker startup', () => {
  const fileReadMs = Math.ceil(34 * 1024 / 50) * 1000;
  for (const ordinary of [400000, 420000]) {
    for (const command of ['start', 'configure']) {
      const limit = modelCommandTimeout(command, ordinary);
      assert(Number.isSafeInteger(limit) && limit >= fileReadMs + ordinary && limit <= 25 * 60000);
    }
    for (const command of ['status', 'stop', 'backup', 'verify-restore']) {
      assert.equal(modelCommandTimeout(command, ordinary), ordinary);
    }
  }
});

test('Only already running, verified infrastructure is allowed to occupy a port', () => {
  const output = busy => Object.entries(registry.services)
    .map(([name, { port }]) => (busy.includes(name) ? 'BUSY ' : 'FREE ') + port + ' ' + name)
    .join('\r\n');
  const existing = { mysql: { running: true } };
  verifyPorts(output(['mysql']), existing);
  assert.throws(() => verifyPorts(output(['mysql']), {}), /Occupied/);
  assert.throws(() => verifyPorts(output(['mysql', 'iam-service']), existing), /iam-service/);
  assert.throws(() => verifyPorts('FREE 12345 bogus', {}), /Incomplete/);
  assert.throws(() => verifyPorts(output([]).replace(/FREE \d+/, 'FREE 1'), {}), /mismatch/);
});

test('Compose ownership, loopback ports and image versions are checked before database access', () => {
  const services = Object.fromEntries(infra.requiredDependencies.map(name => {
    const { image, bindings } = infra.services[name];
    return [name, { image, ports: bindings.map(({ hostPort, containerPort }) =>
      ({ host_ip: registry.host, target: containerPort, published: hostPort })) }];
  }));
  const config = { name: 'yuxuexing-local', services };
  validateCompose(config);
  assert.throws(() => validateCompose({ ...config, name: 'other' }), /project/);
  config.services.mysql.ports[0].host_ip = '0.0.0.0';
  assert.throws(() => validateCompose(config), /loopback/);
  const binding = infra.services.mysql.bindings[0];
  const info = { Config: { Image: infra.services.mysql.image, Labels: {
    'com.docker.compose.project': 'yuxuexing-local',
    'com.docker.compose.service': 'mysql',
    'com.docker.compose.project.working_dir': path.dirname(path.resolve(root, infra.composeFile)),
  } }, HostConfig: { PortBindings: {
    [binding.containerPort + '/tcp']: [{ HostIp: registry.host, HostPort: String(binding.hostPort) }],
  } }, State: { Running: true, Health: { Status: 'healthy' } } };
  assert.equal(validateContainer(info, 'mysql').healthy, true);
  info.Config.Labels['com.docker.compose.project.working_dir'] = os.tmpdir();
  assert.throws(() => validateContainer(info, 'mysql'), /different checkout/);
});

test('Stop never adopts an existing or replacement container', () => {
  const before = { mysql: { running: true, id: 'b'.repeat(64) } };
  const after = { ...before, redis: { running: true, id: 'c'.repeat(64) } };
  const owned = startedHere(before, after);
  assert.deepEqual(stopOwned(owned, after), [after.redis.id]);
  assert.deepEqual(stopOwned(owned, before), []);
  assert.throws(() => stopOwned(owned, { redis: before.mysql }), /replacement/);
  assert.throws(() => stopOwned({ redis: '--flags' }, after), /Invalid/);
});

test('Refuse stale certificates, backup paths, incomplete owner rosters and ACLs outside .runtime', () => {
  const cert = { validFrom: '2026-01-01T00:00:00Z', validTo: '2026-01-03T00:00:00Z' };
  checkCertificateDates(cert, Date.parse(cert.validFrom));
  assert.throws(() => checkCertificateDates(cert, Date.parse(cert.validTo)));
  assert.throws(() => checkCertificateDates(cert, Date.parse(cert.validFrom) - 1));
  assert.throws(() => checkCertificateDates({}));
  assert.equal(path.dirname(backupDirectory(randomUUID())), local);
  for (const id of ['../', '.', 'a'.repeat(36), 'c:/temp', '']) assert.throws(() => backupDirectory(id));
  assert.throws(() => requireOwners(['iam_service']));
  assert.throws(() => secureLocalDirectory(os.tmpdir()));
});

const capture = promisify(execFile);
const powershell = 'powershell.exe';
const wrapper = 'scripts/dev/windows/supervise.ps1';
const cli = 'scripts/dev/windows-local.mjs';
async function waitFor(predicate) {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    assert(Date.now() < deadline, 'Timed out waiting for local job state');
    await wait(100);
  }
}
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

// No network, project changes, PID targeting or actual app launches. Run the real supervisor
// in a miniature checkout against a harmless disposable child.
function fixture(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'phrasestar job '));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)), parent);
    fs.rmSync(dir, { recursive: true, maxRetries: 6, retryDelay: 300 });
  });
  for (const file of [wrapper, cli, 'scripts/dev/windows/host.mjs', infra.portSource, 'config/local-services.json', 'config/b17-runtime-services.json',
    'scripts/dev/windows/local.mjs', 'scripts/dev/windows/mysql.mjs', 'scripts/dev/windows/mail.mjs', 'scripts/database/lib/owner-manifest.mjs']) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(dir, file));
  }
  fs.writeFileSync(path.join(dir, 'scripts/dev/windows/worker.mjs'), [
    "import fs from 'node:fs'; import { spawn } from 'node:child_process';",
    "const session = '.runtime/windows-local/' + process.argv[2] + '/';",
    "const child = spawn(process.execPath, ['-e','setTimeout(()=>{}, 45000)'], {stdio: 'ignore', windowsHide:true});",
    "fs.writeFileSync(session+'ready.json', JSON.stringify({pid:child.pid}));",
    "setInterval(() => { if (fs.existsSync(session+'stop')) process.exit(0); },100);",
  ].join('\n'));
  return { cwd: dir, runtime: path.join(dir, '.runtime/windows-local'), windowsHide: true, timeout: 20_000 };
}

testWindows('CLI survives foreground exit, rejects a second start, removes only its own tree and tolerates repeat stop', async t => {
  const options = fixture(t);
  const call = action => capture(process.execPath, [cli, action], options);
  await call('start');
  const readOwner = () => fs.readFileSync(path.join(options.runtime, 'active'), 'utf8');
  const id = readOwner();
  const { pid } = readJson(path.join(options.runtime, id, 'ready.json'));
  try {
    assert(alive(pid));
    await assert.rejects(call('start'), /another supervisor/);
    assert.equal(readOwner(), id);
    assert(alive(pid));
  } finally { await call('stop'); }
  await waitFor(() => !alive(pid));
  assert.match((await call('stop')).stdout, /No managed/);
});

testWindows('A crashed controller cannot leave its child processes behind', async t => {
  const options = fixture(t);
  const id = randomUUID();
  const session = path.join(options.runtime, id);
  fs.mkdirSync(session, { recursive: true });
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-File', wrapper,
    '-Session', id, '-Mode', 'start'], { ...options, stdio: 'ignore' });
  const ended = once(child, 'exit');
  const ready = path.join(session, 'ready.json');
  let pid;
  try {
    await waitFor(() => fs.existsSync(ready));
    pid = readJson(ready).pid;
    assert(alive(pid));
  } finally {
    child.kill();
    await ended;
  }
  await waitFor(() => !alive(pid));
  const stale = await capture(process.execPath, [cli, 'stop', '--infra'], options);
  assert.match(stale.stdout, /No managed/);
  assert(!fs.existsSync(path.join(session, 'stop')));
});
