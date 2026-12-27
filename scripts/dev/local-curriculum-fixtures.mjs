// L11-05. A clock run only uses its own two new synthetic fixtures. Its
// manifest and clock files live under a private directory in .runtime.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localClient } from './local-learner.mjs';
import { secureLocalDirectory, safeDirectory } from './windows/local.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const accounts = join(root, '.runtime', 'local-accounts');
export const digest = value => createHash('sha256').update(value).digest('hex');

export function runDirectory(id) {
  if (!/^[a-f0-9]{12}$/.test(id)) throw new Error('Invalid run');
  return join(root, '.runtime', 'curriculum-clock-' + id);
}

function fixtures(id, extended = false) {
  return [
    { name: 'c11-' + id + '-a', dailyQuotaMinutes: extended ? 30 : 5, goalCode: 'FOUNDATION', targetLevel: 'A1' },
    { name: 'c11-' + id + '-b', dailyQuotaMinutes: extended ? 45 : 15, goalCode: 'WORKPLACE_DAILY', targetLevel: 'A2' },
  ];
}

function privateText(path) {
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || file.size > 4096) throw new Error('Unsafe synthetic fixture');
  return readFileSync(path, 'utf8');
}

export function credentials(name) {
  if (!/^c11-[a-f0-9]{12}-[ab]$/.test(name)) throw new Error('Synthetic fixture required');
  safeDirectory(accounts);
  const {identifier, password} = JSON.parse(privateText(join(accounts, name + '.json')));
  if (!new RegExp('^lab-' + name + '-[0-9a-f]{10}@local[.]invalid$').test(identifier)
      || typeof password !== 'string' || password.length < 20
      || privateText(join(accounts, name + '.registered')) !== identifier) throw new Error('Synthetic fixture mismatch');
  return { identifier, password };
}

export function readRun(id) {
  const directory = runDirectory(id);
  safeDirectory(directory);
  const hashes = privateText(join(directory, 'owners.txt')).trim().split(/\r?\n/);
  if (hashes.length !== 2 || new Set(hashes).size !== 2 || hashes.some(v => !/^[a-f0-9]{64}$/.test(v))) {
    throw new Error('Invalid fixture owners');
  }
  const extended = existsSync(join(directory, 'extended.txt'));
  if (extended && privateText(join(directory, 'extended.txt')).trim() !== '30,45') throw new Error('Invalid quota set');
  return fixtures(id, extended).map((item, index) => ({...item, owner: hashes[index]}));
}

async function prepare(extended, repair, minuteBudget) {
  const id = randomBytes(6).toString('hex');
  const directory = runDirectory(id);
  mkdirSync(directory, {mode: 0o700});
  secureLocalDirectory(directory);
  const hashes = [];
  for (const {name, ...goal} of fixtures(id, extended)) {
    if (existsSync(join(accounts, name + '.json')) || existsSync(join(accounts, name + '.registered'))) {
      throw new Error('Fixture name was already used');
    }
    const client = localClient();
    try {
      await client.start(name);
      if (!client.calls.some(c => c.route === '/auth/register' && c.status === 201)) throw new Error('New fixture required');
      await client.qualify();
      const {principalId} = await client.call('GET', '/iam/principal/me');
      if (!/^[A-Za-z0-9_.:-]{15,128}$/.test(principalId ?? '')) throw new Error('Missing verified synthetic owner');
      await client.call('PUT', '/learner/targets', {...goal, expectedStateVersion: 0, status:'ACTIVE'}, [200,201]);
      const target = await client.call('GET', '/learner/targets');
      if (target.dailyQuotaMinutes !== goal.dailyQuotaMinutes || target.goalCode !== goal.goalCode
          || target.targetLevel !== goal.targetLevel) throw new Error('Target readback mismatch');
      hashes.push(digest(principalId));
    } finally {
      await client.finish();
    }
  }
  writeFileSync(join(directory, 'owners.txt'), hashes.join('\n') + '\n', {flag:'wx',mode:0o600});
  writeFileSync(join(directory, 'day.txt'), '0\n', {flag:'wx',mode:0o600});
  if (extended) writeFileSync(join(directory, 'extended.txt'), '30,45\n', {flag:'wx', mode:0o600});
  if (repair) writeFileSync(join(directory, 'repair-only.txt'), 'D0,D1,D7\n', {flag:'wx',mode:0o600});
  if (minuteBudget) writeFileSync(join(directory, 'minutes.txt'), 'P1_DAILY_PLAN_V1\n', {flag:'wx',mode:0o600});
  readRun(id);
  console.log(JSON.stringify({result:'PASS', run:id, directory, accounts: 2, placementStarted: false}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || !['--prepare','--prepare-30-45','--prepare-repair','--prepare-minutes','--prepare-minutes-30-45'].includes(process.argv[2])) throw new Error('Invalid fixture mode');
  await prepare(process.argv[2].endsWith('-30-45'), process.argv[2] === '--prepare-repair',
    process.argv[2].startsWith('--prepare-minutes')).catch(error => {
    console.error(JSON.stringify({result:'FAIL', error:/^[a-zA-Z0-9 /-]{1,90}$/.test(error.message) ? error.message : error.name}));
    process.exitCode = 1;
  });
}
