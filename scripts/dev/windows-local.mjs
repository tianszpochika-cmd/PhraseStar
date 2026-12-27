#!/usr/bin/env node
// Windows local lifecycle. The supervisor never takes ownership of an existing process.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { checkDocker, containers, docker, local, modelCommandTimeout, preparePrivateDirectory, readJson, root, run, safeDirectory, stopOwned, withLifecycleLock } from './windows/local.mjs';
import { backup, verifyRestore } from './windows/mysql.mjs';
import { mail } from './windows/mail.mjs';

const usage = 'node scripts/dev/windows-local.mjs start [--bootstrap|--experience|--with-ai] | status [--with-ai] | stop [--infra|--with-ai] | open [learner|admin|h5|site|--verify] | backup [--with-ai] | verify-restore <backup-id> [<ai-backup-id>] | cold-backup | verify-cold <cold-id> | verify-fresh | ai configure|start|stop|status|backup|verify-restore [<id>] | mail start|stop|status';
function experiment(command, value) {
  const actions = ['configure','start','stop','status','backup','verify-restore'];
  assert(actions.includes(command) && (command === 'verify-restore' ? /^[a-f0-9-]{36}$/.test(value) : value === undefined), usage);
  run(process.execPath, ['services/ai-orchestrator/windows-local.mjs', command, ...(value ? [value] : [])],
    { stdio: 'inherit', timeout: modelCommandTimeout(command, 400000) });
}

// This profile never enables a simulated clock or grants IAM rights.
function experience(withAi) {
  // A verified local inventory may be pinned by the operator for this
  // checkout. Never pick the newest directory or expose paths to Vite.
  const recordingManifest=path.join(local,'skill-audio.json');
  if (!process.env.MEDIA_LOCAL_SKILL_AUDIO_ENABLED && !process.env.PHRASESTAR_REHEARSAL_ID
      && fs.existsSync(recordingManifest)) {
    safeDirectory(local);
    const info=fs.lstatSync(recordingManifest);
    assert(info.isFile() && info.nlink===1 && info.size<=256,'Invalid local audio selection');
    const chosen=readJson(recordingManifest);
    assert.deepEqual(Object.keys(chosen).sort(),['digest','id']);
    assert(typeof chosen.id==='string' && /^[a-f0-9]{12}$/.test(chosen.id)
      && typeof chosen.digest==='string' && /^[a-f0-9]{64}$/.test(chosen.digest));
    const directory=path.join(root,'.runtime','local-skill-audio-'+chosen.id);
    safeDirectory(directory);
    Object.assign(process.env,{MEDIA_LOCAL_SKILL_AUDIO_ENABLED:'true', MEDIA_LOCAL_SKILL_AUDIO_DIRECTORY:directory,
      MEDIA_LOCAL_SKILL_AUDIO_DIGEST:chosen.digest});
  }
  Object.assign(process.env, {
    VITE_LOCAL_SKILL_AUDIO: process.env.MEDIA_LOCAL_SKILL_AUDIO_ENABLED==='true' ? '1' : '0',
    CONTENT_PLACEMENT_LOCAL_ENABLED: 'true', CONTENT_CURRICULUM_LOCAL_ENABLED: 'true',
    CONTENT_OUTLINE_LOCAL_ENABLED: 'true', VITE_LOCAL_OUTLINE: '1',
    CONTENT_LEXICON_LOCAL_ENABLED: 'true', VITE_LOCAL_LEXICON: '1',
    ASSESSMENT_LOCAL_GRAMMAR_ENABLED: 'true', VITE_LOCAL_GRAMMAR: '1',
    CONTENT_LOCAL_READING_ENABLED: 'true', LEARNING_LOCAL_READING_ENABLED: 'true', VITE_LOCAL_READING: '1',
    VITE_LOCAL_MAILBOX: '1',
    ASSESSMENT_PROTECTED_READING_ENABLED: 'true', ASSESSMENT_LOCAL_SKILLS_ENABLED: 'true',
    LEARNING_LOCAL_STUDY_TIME_ENABLED: 'true',
    LEARNING_LOCAL_MINUTE_BUDGET_ENABLED: process.env.LEARNING_LOCAL_MINUTE_BUDGET_ENABLED==='false' ? 'false' : 'true',
    LEARNING_LOCAL_REPAIR_DELAY_ENABLED: 'true',
    LOCAL_SUPPORT_FILES_ENABLED: 'true', VITE_LOCAL_SUPPORT_FILES: '1',
    LOCAL_ACTIVITY_METRICS_ENABLED: 'true', VITE_LOCAL_METRICS: '1',
    LOCAL_OPERATIONS_ENABLED: 'true', VITE_LOCAL_OPERATIONS: '1',
    COMMERCE_LOCAL_SANDBOX_ENABLED: 'true', VITE_LOCAL_COMMERCE: '1',
    COMMERCE_PAYMENT_ENABLED: 'false', COMMERCE_REAL_PROVIDERS_ENABLED: 'false',
    COMMERCE_PAYMENT_ENVIRONMENT: 'DISABLED',
    GAMIFICATION_LOCAL_GAMES_ENABLED: 'true', VITE_LOCAL_GAMES: '1',
    SOCIAL_LOCAL_ROOM_ENABLED: 'true', VITE_LOCAL_ROOM: '1',
    VITE_LOCAL_PRACTICE: '1', VITE_LOCAL_PLACEMENT: '1', VITE_LOCAL_STUDY_TIME: '1',
    VITE_LOCAL_AI: withAi ? '1' : '0',
  });
}
function active() {
  const owner = path.join(local, 'active');
  if (!fs.existsSync(owner)) return null;
  safeDirectory(path.dirname(local));
  safeDirectory(local);
  assert(fs.lstatSync(owner).isFile(), 'Invalid supervisor marker');
  // The supervisor holds FileShare.Read until exiting. A writable pointer is stale, e.g.
  // after Windows tore down the controller and its job without running the finally block.
  try {
    fs.closeSync(fs.openSync(owner, 'r+'));
    return null;
  } catch (error) {
    if (!['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) throw error;
  }
  const id = fs.readFileSync(owner, 'utf8');
  assert(/^[a-f0-9-]{36}$/.test(id), 'Invalid session');
  const dir = path.join(local, id);
  safeDirectory(dir);
  return fs.existsSync(path.join(dir, 'done')) ? null : dir;
}

function requestStop(dir) {
  const file = path.join(dir, 'stop');
  try {
    fs.writeFileSync(file, path.basename(dir), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    assert(fs.lstatSync(file).isFile() && fs.readFileSync(file, 'utf8') === path.basename(dir),
      'Stop marker is not owned by this session');
  }
}

async function start(bootstrap, withAi = false) {
  preparePrivateDirectory();
  if (process.env.GAMIFICATION_LOCAL_GAMES_ENABLED === 'true') {
    const { prepareGameDeck } = await import('../content/local-game-deck.mjs');
    process.env.GAMIFICATION_LOCAL_GAMES_DECK = prepareGameDeck(local);
  }
  const owner = path.join(local, 'active');
  if (fs.existsSync(owner)) assert(fs.lstatSync(owner).isFile(), 'Invalid supervisor marker');
  const id = randomUUID();
  const dir = path.join(local, id);
  fs.mkdirSync(dir);
  if (process.env.PHRASESTAR_REHEARSAL_ID) {
    fs.writeFileSync(path.join(dir,'rehearsal'),process.env.COMPOSE_PROJECT_NAME,{flag:'wx',mode:0o600});
  }
  const log = path.join(dir, 'supervisor.log');
  console.log('Private session logs: ' + dir);
  let exited = false;
  // Windows PowerShell 5.1 can silently exit with DETACHED_PROCESS. Detach a Node host
  // and let it own the supervisor until stop, independent of the foreground CLI's lifetime.
  const supervisor = spawn(process.execPath, ['scripts/dev/windows/host.mjs', id, bootstrap ? 'bootstrap' : 'start'],
    { windowsHide: true, cwd: root, detached: true, stdio: 'ignore' });
  supervisor.once('error', () => { exited = true; });
  supervisor.once('exit', () => { exited = true; });
  supervisor.unref();

  // During a supervised start, Ctrl+C requests shutdown of this session only.
  const cancel = () => requestStop(dir);
  process.once('SIGINT', cancel);
  let stage;
  for (;;) {
    if (exited || fs.existsSync(path.join(dir, 'done'))) {
      throw new Error('Start failed or another supervisor is running. Inspect ' + log);
    }
    const progress = path.join(dir, 'stage');
    if (fs.existsSync(progress)) {
      const next = fs.readFileSync(progress, 'utf8');
      if (next && next !== stage) console.log(stage = next);
    }
    if (fs.existsSync(path.join(dir, 'ready.json'))) {
      if (withAi) {
        // A full model read can saturate storage for several minutes. The
        // earlier JVM smoke cannot establish readiness after that load.
        console.log('Web services started. Checking the local model before final readiness.');
        experiment('start');
        assert.equal(active(),dir,'Session ended while preparing the local model');
        run(process.execPath, ['scripts/dev/local-runtime-smoke.mjs'], {timeout:45000});
        experiment('status');
      }
      console.log('Ready. See ' + path.join(dir, 'ready.json'));
      return;
    }
    await wait(750);
  }
}

async function stop(withInfra) {
  const dir = active();
  if (!dir) {
    console.log('No managed session. Existing processes and containers left untouched.');
    return;
  }
  requestStop(dir);
  const deadline = Date.now() + 90_000;
  while (!fs.existsSync(path.join(dir, 'done'))) {
    assert(Date.now() < deadline, 'No shutdown acknowledgement. No PID or container will be forcibly stopped.');
    await wait(500);
  }
  if (withInfra) {
    checkDocker();
    const receipt = path.join(dir, 'stopped.json');
    assert(fs.lstatSync(receipt).isFile(), 'Missing shutdown receipt');
    const ids = stopOwned(readJson(receipt), containers());
    if (ids.length) docker('stop', ...ids);
    console.log('Stopped ' + ids.length + ' owned containers; volumes retained.');
  }
  console.log('Managed session ended.');
}

async function main([command, flag, ...rest]) {
  if (!command || command === '--help') return console.log(usage);
  assert(process.platform === 'win32' && rest.length <= 1, usage);
  if (command === 'ai') return experiment(flag, rest[0]);
  if (command === 'open' && !rest.length) {
    const {openBrowser,verifyBrowser}=await import('./windows/open.mjs');
    return flag==='--verify'?verifyBrowser():openBrowser(flag??'learner',active());
  }
  if (['cold-backup','verify-fresh','verify-cold'].includes(command) && !rest.length) {
    const { rehearse } = await import('./windows/rehearsal.mjs');
    return rehearse(command,flag,active);
  }
  if (command === 'mail' && !rest.length && ['start','status','stop'].includes(flag)) return console.log(JSON.stringify(mail(flag)));
  if (command === 'verify-restore' && flag) {
    await verifyRestore(flag);
    if (rest.length) experiment('verify-restore', rest[0]);
    return;
  }
  assert(!rest.length, usage);
  const withAi = flag === '--with-ai';
  if (command === 'start' && (flag === '--experience' || withAi)) {
    experience(withAi);
    process.env.IAM_LOCAL_MAILPIT_ENABLED = 'true';
    await start(false, withAi);
    return;
  }
  if (command === 'start' && (!flag || flag === '--bootstrap')) return start(Boolean(flag));
  if (command === 'stop' && withAi) {
    experiment('stop');
    return stop(false);
  }
  if (command === 'stop' && (!flag || flag === '--infra')) return stop(Boolean(flag));
  if (command === 'status' && (!flag || withAi)) {
    const current = active();
    console.log('Session: ' + (current ?? 'not managed by this tool'));
    if (current && fs.existsSync(path.join(current,'mail-owned'))) {
      const mailbox = mail('status');
      assert(mailbox.healthy,'Mailpit is not ready');
      console.log('Local synthetic mailbox healthy');
    }
    checkDocker();
    run(process.execPath, ['scripts/check-local-infra.mjs', '--require-healthy'], { stdio: 'inherit' });
    run(process.execPath, ['scripts/dev/local-runtime-smoke.mjs'], { stdio: 'inherit' });
    if (withAi) experiment('status');
    return;
  }
  if (command === 'backup' && (!flag || withAi)) {
    await backup();
    if (withAi) experiment('backup');
    return;
  }
  throw new Error(usage);
}

const execute = () => main(process.argv.slice(2));
const serial = ['start','stop','backup','cold-backup','verify-fresh','verify-cold'].includes(process.argv[2]);
(serial ? withLifecycleLock(execute) : execute()).catch(error => {
  console.error('[windows-local] ' + error.message);
  process.exitCode = 1;
});
