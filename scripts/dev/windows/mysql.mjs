import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { runtimeOwners } from '../../database/lib/owner-manifest.mjs';
import { ownerMigrationFiles } from '../../database/lib/migration-utils.mjs';
import { checkDocker, containers, docker, infra, local, preparePrivateDirectory, readJson, root, run, safeDirectory } from './local.mjs';

const schemas = runtimeOwners(root).map(owner => owner.schema).sort();
assert(schemas.length && schemas.every(s => /^[a-z][a-z0-9_]+$/.test(s)));
const names = schemas.map(name => "'" + name + "'").join(',');
const inventory = "SELECT table_schema,table_name,table_type FROM information_schema.tables WHERE table_schema IN (" + names + ") ORDER BY 1,2,3";
const mysql = 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names ';
const transfers = { timeout: 600_000, maxBuffer: 1024 * 1024 };

export function ownerSchemas(container) {
  const sql = 'SELECT schema_name FROM information_schema.schemata WHERE schema_name IN (' + names + ') ORDER BY 1';
  return query(container, sql).split(/\r?\n/).filter(Boolean);
}
const query = (id, sql) => docker('exec', id, 'sh', '-ec', mysql + '-e "$1"', '--', sql);

export function requireOwners(current) {
  assert.deepEqual(current, schemas, 'Missing owner schemas, check the local development guide');
}

export function migrationState(files,history) {
  assert(files.length>0 && new Set(files.map(f=>Number(f.version))).size===files.length,'Missing or duplicate migration version');
  const recorded=new Map();
  for(const row of history.split(/\r?\n/).filter(Boolean)) {
    const [version,checksum,...extra]=row.split('\t');
    assert(!extra.length && /^[1-9]\d*$/.test(version) && /^[a-f0-9]{64}$/.test(checksum)
      && !recorded.has(Number(version)),'Invalid migration history');
    recorded.set(Number(version),checksum);
  }
  const pending=[], changed=[];
  for(const file of files) {
    const version=Number(file.version);
    if(!recorded.has(version))pending.push(version);
    else if(recorded.get(version)!==file.checksum)changed.push(version);
    recorded.delete(version);
  }
  return {pending,changed,unrecognized:[...recorded.keys()]};
}

// Check every externally migrated schema before Java can advertise readiness.
// IAM is self-migrating. This function never baselines, applies DDL or changes grants.
export function requireAppliedMigrations(container) {
  const issues=[];
  for(const owner of runtimeOwners(root).filter(row=>row.migrationMode==='external')) {
    assert(schemas.includes(owner.schema));
    const files=ownerMigrationFiles(owner);
    const history=query(container,'SELECT version,checksum FROM '+owner.schema+'.p1r_schema_history ORDER BY version');
    const state=migrationState(files,history);
    if(Object.values(state).some(v=>v.length))issues.push({service:owner.id,...state});
  }
  if(issues.length)throw new Error('Owner migration preflight failed. Check the recorded history and local development guide. '+JSON.stringify(issues));
}

export function backupDirectory(id) {
  assert(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id), 'Expected the backup ID, not a path');
  return path.join(local, 'backup-' + id);
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function backup() {
  checkDocker();
  const source = containers(['mysql']).mysql;
  assert(source?.healthy, 'Local Compose MySQL must be healthy');
  requireOwners(ownerSchemas(source.id));
  const tables = query(source.id, inventory);
  assert(tables, 'No owner tables');
  preparePrivateDirectory();
  const backupId = randomUUID();
  const dir = backupDirectory(backupId);
  fs.mkdirSync(dir, { mode: 0o700 });
  const file = path.join(dir, 'owners.sql');
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    run('docker', ['exec', source.id, 'sh', '-ec',
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump --user=root --single-transaction --quick --hex-blob ' +
      '--set-gtid-purged=OFF --no-tablespaces --events --routines --databases "$@"', '--', ...schemas],
      { ...transfers, stdio: ['ignore', fd, 'pipe'] });
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  assert.equal(query(source.id, inventory), tables, 'Schema inventory changed while dumping');
  const manifest = { version: 1, backupId, createdAt: new Date().toISOString(), image: source.image,
    schemas, tables, sha256: await digest(file) };
  fs.writeFileSync(path.join(dir, 'receipt.json'), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ backupId, directory: dir, databases: schemas.length, tables: tables.split('\n').length }));
}

export async function verifyRestore(id) {
  const dir = backupDirectory(id);
  const file = path.join(dir, 'owners.sql');
  checkDocker();
  safeDirectory(path.dirname(local));
  safeDirectory(local);
  safeDirectory(dir);
  for (const item of ['owners.sql', 'receipt.json']) assert(fs.lstatSync(path.join(dir, item)).isFile());
  const manifest = readJson(path.join(dir, 'receipt.json'));
  assert(manifest.version === 1 && manifest.backupId === id, 'Invalid backup receipt');
  requireOwners(manifest.schemas);
  assert.equal(await digest(file), manifest.sha256, 'Backup integrity check failed');
  const image = docker('image', 'inspect', '--format', '{{.Id}}', infra.services.mysql.image);
  assert(image === manifest.image && /^sha256:[a-f0-9]{64}$/.test(image), 'MySQL image changed since backup');

  // No TCP listener, host mounts, existing volumes or access to the running stack.
  const dest = run('docker', ['run', '-d', '--rm', '--network', 'none', '--tmpfs', '/var/lib/mysql:rw,nosuid,nodev',
    '-e', 'MYSQL_ROOT_PASSWORD', image, '--skip-networking', '--event-scheduler=OFF'],
    { env: { ...process.env, MYSQL_ROOT_PASSWORD: randomBytes(32).toString('hex') } });
  assert(/^[a-f0-9]{64}$/.test(dest));
  try {
    const deadline = Date.now() + 120_000;
    for (;;) {
      try {
        // The entrypoint also brings up a short-lived bootstrap server. Wait for PID 1.
        if (docker('exec', dest, 'cat', '/proc/1/comm') === 'mysqld' && query(dest, 'SELECT 1') === '1') break;
      } catch { /* not ready yet */ }
      assert(Date.now() < deadline, 'Isolated MySQL readiness timeout');
      await wait(1200);
    }
    const input = fs.openSync(file, 'r');
    try {
      run('docker', ['exec', '-i', dest, 'sh', '-ec', mysql + '--binary-mode'],
        { ...transfers, stdio: [input, 'ignore', 'pipe'] });
    } finally { fs.closeSync(input); }
    requireOwners(ownerSchemas(dest));
    assert.equal(query(dest, inventory), manifest.tables, 'Restored schema inventory differs');
    // The pinned minimal MySQL image includes mysql, but not mysqlcheck.
    const tables = manifest.tables.split('\n').map(row => {
      const [schema, table] = row.trim().split('\t');
      assert(schemas.includes(schema) && /^[A-Za-z0-9_]+$/.test(table));
      return '`' + schema + '`.`' + table + '`';
    });
    const results = query(dest, 'CHECK TABLE ' + tables.join(',')).split(/\r?\n/);
    assert.equal(results.length, tables.length, 'Unexpected table check response');
    assert(results.every(row => row.endsWith('\tstatus\tOK')), 'Restored table check failed');
    console.log(JSON.stringify({ verified: id, databases: schemas.length, tables: manifest.tables.split('\n').length }));
  } finally {
    docker('rm', '-f', dest);
  }
}
