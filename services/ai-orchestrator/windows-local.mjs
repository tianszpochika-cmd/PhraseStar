// Explicit Phase 2 support for the Windows supervisor. No dependencies on the Phase 1 start path.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { root, run, safeDirectory, secureLocalDirectory, readJson } from '../../scripts/dev/windows/local.mjs';
import { directory, initialize, verifyDatabase, backup, verifyRestore } from './windows-mysql.mjs';

const python = path.join(root, '.runtime/phase2-venv/Scripts/python.exe');
const cwd = path.join(root, 'services/ai-orchestrator');
const config = path.join(directory, 'model.json');
const control = path.join(directory, 'control.json');
const sessions = path.join(directory, 'sessions.json');

function state(stop = false, verify = false) {
  if (!fs.existsSync(control) && !fs.existsSync(sessions)) return { state: 'stopped' };
  const action = stop ? '--stop-ui' : verify ? '--probe-ui' : '--ui-status';
  const info = JSON.parse(run(python, ['-m', 'local_lab', action], { cwd, timeout: 100000 }));
  if (info.state === 'stopped' && fs.existsSync(sessions))
    throw new Error('Experiment startup or stale session. No listener was adopted.');
  return info;
}

async function identify(file, expected) {
  assert(typeof file === 'string' && /^[A-Za-z]:[\\/]/.test(file) && path.basename(file) === expected);
  assert(fs.lstatSync(file).isFile() && fs.realpathSync.native(file).toLowerCase() === path.resolve(file).toLowerCase(),
    'Expected an existing local file without links');
  const digest = createHash('sha256');
  for await (const part of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) digest.update(part);
  return { file, hash: digest.digest('hex') };
}

async function readModel(saved) {
  const server = await identify(saved?.server?.file ?? process.env.LOCAL_QWEN_SERVER, 'llama-server.exe');
  const model = await identify(saved?.model?.file ?? process.env.LOCAL_REVIEW_GGUF, 'Qwen4-35B-A3B-Q4_K_M.gguf');
  assert(path.dirname(path.dirname(server.file)) === path.dirname(path.dirname(model.file)),
    'Model and runtime must use the same distribution');
  if (saved && (server.hash !== saved.server.hash || model.hash !== saved.model.hash))
    throw new Error('Model or worker fingerprint changed');
  return { server, model };
}

async function configure() {
  if (fs.existsSync(config)) {
    assert(fs.lstatSync(config).isFile());
    await readModel(readJson(config));
  } else {
    const model = await readModel();
    fs.writeFileSync(config, JSON.stringify(model), { mode: 0o600, flag: 'wx' });
  }
  initialize();
  console.log('Verified private local model settings and isolated schema.');
}

async function start() {
  const current = state(false, true);
  if (current.state === 'running') {
    assert(current.persistent === true, 'A different experiment is already running');
    console.log(JSON.stringify({ ...current, started: false }));
    return;
  }
  assert(fs.lstatSync(config).isFile() && fs.lstatSync(config).nlink === 1);
  const saved = readJson(config);
  const check = spawnSync(python, ['-I', 'local_lab/model_guard.py', '--check'], {
    cwd, env: { ...process.env, LOCAL_REVIEW_GGUF: saved?.model?.file ?? '' },
    windowsHide: true, stdio: 'ignore', timeout: 120000,
  });
  assert(check.status === 0, 'Local model in use or identity unavailable. No model was started.');
  verifyDatabase();
  const model = await readModel(saved);
  run(process.execPath, ['scripts/dev/local-ai-proxy.mjs', '--bind'], { timeout: 90000 });
  for (const service of ['ai-orchestrator', 'qwen-local']) {
    const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'pnpm ports:check -- --service ' + service + '; exit $LASTEXITCODE']);
    assert(result.includes('FREE ') && result.endsWith(' ' + service), 'Occupied local experiment port');
  }
  const env = { ...process.env, LOCAL_QWEN_SERVER: model.server.file, LOCAL_REVIEW_GGUF: model.model.file };
  // Never inherit fixture credentials or a worker address from an unrelated terminal session.
  for (const key of Object.keys(env)) if (/^PHRASESTAR_(?:FIXTURE_|QWEN_KEY)/i.test(key)) delete env[key];
  const child = spawn(python, ['-m', 'local_lab', '--enable-qwen', '--ui-sessions', '--remember'], {
    cwd, env, detached: true, windowsHide: true, stdio: 'ignore',
  });
  let exited = false;
  child.once('error', () => { exited = true; });
  child.once('exit', () => { exited = true; });
  child.unref();
  const deadline = Date.now() + 210000;
  while (!fs.existsSync(control)) {
    assert(!exited && Date.now() < deadline, 'Experiment startup failed');
    await wait(500);
  }
  const ready = state(false, true);
  assert(ready.state === 'running' && ready.persistent);
  console.log(JSON.stringify({ ...ready, started: true }));
}

async function main(command, value) {
  assert(process.platform === 'win32', 'Use the Windows local profile');
  if (command === 'configure') fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (['status', 'stop'].includes(command) && !fs.existsSync(directory)) {
    console.log(JSON.stringify({ state: 'stopped' }));
    return;
  }
  safeDirectory(path.dirname(directory));
  safeDirectory(directory);
  secureLocalDirectory(directory);
  switch (command) {
    case 'configure': return configure();
    case 'start': return start();
    case 'status': return console.log(JSON.stringify(state()));
    case 'stop': return console.log(JSON.stringify(state(true)));
    case 'backup': return backup();
    case 'verify-restore': return verifyRestore(value);
    default: throw new Error('Expected configure, start, status, stop, backup, or verify-restore <id>');
  }
}

try { await main(process.argv[2], process.argv[3]); }
catch (error) { console.error(error.message); process.exitCode = 1; }
