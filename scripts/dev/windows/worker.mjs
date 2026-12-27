// Private entry point. Must run inside supervise.ps1's Windows job.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mail } from './mail.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { localCertificate } from '../local-iam.mjs';
import { prepareManagedIamTls } from '../../redesign/r3-local-https/prepare-iam-tls.mjs';
import { checkCertificateDates, checkDocker, containers, infra, local, readJson, root, run, safeDirectory, startedHere, verifyPorts } from './local.mjs';
import { ownerSchemas, requireOwners, requireAppliedMigrations } from './mysql.mjs';

const [id, mode] = process.argv.slice(2);
assert(/^[0-9a-f-]{36}$/.test(id) && ['start', 'bootstrap'].includes(mode));
const dir = path.join(local, id);
safeDirectory(dir);
assert.equal(fs.readFileSync(path.join(local, 'active'), 'utf8'), id);
assert.equal(process.env.PHRASESTAR_WINDOWS_JOB, id, 'Use windows-local.mjs start');
const boot = mode === 'bootstrap';
const common = { windowsHide: true, cwd: root };
const pnpm = 'pnpm.cmd';
const output = name => path.join(dir, name);
const interrupted = () => fs.existsSync(output('stop'));
const long = { stdio: 'inherit', timeout: 30 * 60_000 };
const owned = {};
let childFailure;

function step(name) {
  assert(!interrupted(), 'Stop requested');
  console.log(name);
  fs.writeFileSync(output('stage'), name);
}
function packageStep(...args) {
  // Commands here are constants, never shell arguments from the caller.
  step('pnpm ' + args.join(' '));
  run(pnpm, args, { ...long, shell: true });
}
function ports(before) {
  const check = spawnSync(pnpm, ['ports:check'], { ...common, shell: true, encoding: 'utf8' });
  if (check.error) throw check.error;
  verifyPorts(check.stdout, before);
}
function tls() {
  const gitBin = path.join(process.env.ProgramFiles, 'Git/mingw64/bin');
  if (fs.existsSync(path.join(gitBin, 'openssl.exe'))) process.env.PATH += path.delimiter + gitBin;
  const result = prepareManagedIamTls(root);
  if (result.moved) step('Moved and verified private IAM files for this checkout');
  if (result.renewed) step('Renewed loopback certificate, preserving both key identities');
  checkCertificateDates(new X509Certificate(localCertificate()));
}

function prepare() {
  step('Checking Docker Desktop and fixed ports');
  checkDocker();
  const before = containers();
  ports(before);
  // Override inherited container targets so initialization cannot mutate a different project.
  Object.assign(process.env, {
    MYSQL_RUNTIME_MODE: 'docker', MYSQL_COMPOSE_FILE: infra.composeFile, MYSQL_COMPOSE_SERVICE: 'mysql',
    MYSQL_HOST: infra.host, REDIS_HOST: infra.host, KAFKA_HOST: infra.host,
  });
  step('Checking IAM loopback TLS');
  tls();
  if (boot) packageStep('install', '--frozen-lockfile');
  packageStep('infra:check');
  step('Waiting for the registered Compose dependencies');
  run('docker', ['compose', '-f', infra.composeFile, 'up', '-d', '--no-recreate', '--wait',
    '--wait-timeout', '180', ...infra.requiredDependencies], long);
  const current = containers();
  Object.assign(owned, startedHere(before, current));
  run(process.execPath, ['scripts/check-local-infra.mjs', '--require-healthy'], long);
  const existing = ownerSchemas(current.mysql.id);
  if (boot) {
    // Never run the account-reconciling script on an existing owner database.
    assert(!existing.length, 'Owner schemas already exist; use start without --bootstrap');
    assert(!before.redis?.running && !before.kafka?.running, 'Bootstrap requires idle Redis and Kafka');
    process.env.REDIS_CONTAINER = current.redis.id;
    process.env.KAFKA_CONTAINER = current.kafka.id;
    packageStep('b28:owner-schemas');
    packageStep('db:prepare:iam');
    packageStep('redis:acl');
    packageStep('p1r:kafka:topics', '--', '--apply');
    process.env.IAM_IDEMPOTENCY_V13_WRITERS_DRAINED = 'true';
    packageStep('services:build', '--', '--all');
  }
  requireOwners(ownerSchemas(current.mysql.id));
  step('Checking owner migration versions and checksums');
  requireAppliedMigrations(current.mysql.id);
  step('Checking private MinIO bucket');
  run('docker', ['compose', '-f', infra.composeFile, 'run', '--rm', '--no-deps', 'minio-init'], long);
  ports(current);
}

// The Windows job can outlive Nuxt's cleanup handler. Only preserve a stale,
// project-local dev lock when the registered port is free and its PID no longer exists.
function archiveNuxtLock() {
  const site = path.resolve(root,'apps/official-site');
  const location = path.join(site,'.nuxt','nuxt.lock');
  if (!fs.existsSync(location)) return;
  const stat = fs.lstatSync(location);
  assert(stat.isFile() && stat.nlink === 1 && stat.size <= 4096
    && fs.realpathSync.native(location).toLowerCase() === location.toLowerCase(),'Unexpected Nuxt lock location');
  const lock = readJson(location);
  const registry = readJson(path.join(root,infra.portSource));
  assert(lock.command === 'dev' && path.resolve(lock.cwd).toLowerCase() === site.toLowerCase()
    && lock.hostname === registry.host && lock.port === registry.services['official-site-dev'].port
    && Number.isSafeInteger(lock.pid) && lock.pid > 0,'Unknown Nuxt lock owner');
  try { process.kill(lock.pid,0); }
  catch (error) {
    if (error.code !== 'ESRCH') throw error;
    const current = fs.lstatSync(location);
    assert(current.ino===stat.ino && current.mtimeMs===stat.mtimeMs,'Nuxt lock changed during startup');
    fs.renameSync(location,output('previous-nuxt-lock.json'));
    return;
  }
  throw new Error('Nuxt dev lock still has a live PID: '+lock.pid);
}

function launch(name, command, args) {
  const fd = fs.openSync(output(name + '.log'), 'wx', 0o600);
  try {
    const child = spawn(command, args, { ...common, shell: command === pnpm, stdio: ['ignore', fd, fd] });
    const fail = detail => {
      console.error(name + ' exited unexpectedly (' + detail + '); closing the managed job');
      childFailure = new Error(name + ' exited unexpectedly');
    };
    child.once('error', err => fail(err.code));
    child.once('exit', (code, signal) => fail(code ?? signal));
  } finally { fs.closeSync(fd); }
}

try {
  prepare();
  archiveNuxtLock();
  if (process.env.IAM_LOCAL_MAILPIT_ENABLED === 'true') {
    step('Checking synthetic loopback mailbox');
    const result = mail('start');
    if (result.started) fs.writeFileSync(output('mail-owned'),id,{flag:'wx',mode:0o600});
  }
  step('Waiting for the v2 services and four frontends');
  launch('services', process.execPath, ['scripts/runtime/run-v2-services.mjs', '--all', '--timeout-ms', '120000']);
  for (const name of ['learner-web', 'admin-web', 'official-site', 'mobile']) {
    launch(name, pnpm, ['--filter', '@englishflow/' + name, name === 'mobile' ? 'dev:h5' : 'dev']);
  }
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    if (childFailure) throw childFailure;
    assert(!interrupted(), 'Stop requested');
    const result = spawnSync(process.execPath, ['scripts/dev/local-runtime-smoke.mjs'],
      { ...common, encoding: 'utf8', timeout: 45_000 });
    if (result.status === 0) {
      fs.writeFileSync(output('ready.json'), result.stdout, { flag: 'wx' });
      break;
    }
    assert(Date.now() < deadline, 'Readiness timed out');
    await wait(3500);
  }
  while (!interrupted()) {
    if (childFailure) throw childFailure;
    await wait(500);
  }
} finally {
  if (fs.existsSync(output('mail-owned')) && fs.readFileSync(output('mail-owned'),'utf8') === id) {
    mail('stop');
  }
  // The foreground stop command waits for job closure before stopping any infrastructure.
  if (interrupted()) fs.writeFileSync(output('stopped.json'), JSON.stringify(owned), { flag: 'wx' });
}
// The job supervisor closes all app handles when our worker returns.
process.exit(0);
