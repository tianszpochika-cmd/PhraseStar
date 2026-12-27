// L16-04. Isolated, local-only provisioning and restore rehearsal. Never touches a Phase 1 schema.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { checkDocker, containers, docker, readJson, root, run, secureLocalDirectory } from '../../scripts/dev/windows/local.mjs';

export const directory = path.join(root, '.runtime', 'phase2-ui');
const schema = 'phrasestar_phase2_lab';
const user = 'phrasestar_lab_turns';
const migrations = fs.readFileSync(new URL('db/V1__isolated_memory.sql', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const checksum = hash(migrations);
const sql = 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names --binary-mode';
const query = (id, input) => run('docker', ['exec', '-i', id, 'sh', '-ec', sql], { input, timeout: 90000 });
const counts = 'SELECT (SELECT COUNT(*) FROM lab_owner), (SELECT COUNT(*) FROM lab_turn), ' +
  '(SELECT checksum FROM lab_migration WHERE version=1)';
// MySQL normalizes JSON in both the live and restored data directories. Hash each row in
// MySQL so identifiers, deletion markers and conversations never leave the lab database.
const inventory = [
  'USE ' + schema,
  'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY',
  "SELECT CONCAT('O:',SHA2(JSON_ARRAY(subject,revision,consent,erased_keys),256)) FROM lab_owner ORDER BY subject",
  "SELECT CONCAT('T:',SHA2(JSON_ARRAY(seq,subject,request_id,request_key,fingerprint,payload),256)) FROM lab_turn ORDER BY seq",
  'COMMIT',
].join(';\n') + ';';

export function digestRows(output, current) {
  const rows = output ? output.split(/\r?\n/) : [];
  const owners = Number(current[0]);
  assert(rows.length === owners + Number(current[1]) &&
    rows.every((row, index) => /^[OT]:[a-f0-9]{64}$/.test(row) && row[0] === (index < owners ? 'O' : 'T')),
  'Lab inventory changed or returned an incomplete digest');
  return hash('lab-row-v1\n' + rows.join('\n'));
}

export function verifyInventory(saved, restored) {
  if (!Object.hasOwn(saved, 'inventory') && !Object.hasOwn(saved, 'inventoryVersion')) {
    return 'legacy-counts-and-tables';
  }
  assert(saved.inventoryVersion === 1 && typeof saved.inventory === 'string' &&
    /^[a-f0-9]{64}$/.test(saved.inventory) && saved.inventory === restored, 'Restored lab data differs from backup');
  return 'row-digest-v1';
}

function mysql() {
  checkDocker();
  const instance = containers(['mysql']).mysql;
  assert(instance?.healthy && instance.running, 'Local project MySQL required');
  return instance;
}

export function verifyDatabase() {
  const source = mysql();
  const file = path.join(directory, 'database.json');
  assert(fs.lstatSync(file).isFile() && fs.lstatSync(file).nlink === 1);
  const database = readJson(file);
  assert(database.schema === schema && database.user === user && database.checksum === checksum);
  assert(/^[0-9a-f]{64}$/.test(database.password));
  const current = query(source.id, 'USE ' + schema + '; ' + counts).split('\t');
  assert(current.length === 3 && current[2] === checksum, 'Migration mismatch');
  return { source, current };
}

export function initialize() {
  const source = mysql();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  secureLocalDirectory(directory);
  const file = path.join(directory, 'database.json');
  if (!fs.existsSync(file)) {
    const occupied = query(source.id, 'SELECT (SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name="' +
      schema + '") + (SELECT COUNT(*) FROM mysql.user WHERE user="' + user + '")');
    assert(occupied === '0', 'Existing lab schema or account is not owned by this checkout');
    const password = randomBytes(32).toString('hex');
    fs.writeFileSync(file, JSON.stringify({ schema, user, checksum, password }), { flag: 'wx', mode: 0o600 });
    // SQL and generated secret are supplied over stdin, never as Docker arguments or in a log.
    query(source.id, [
      'CREATE DATABASE ' + schema + ' DEFAULT CHARACTER SET utf8mb4;',
      'USE ' + schema + ';', migrations,
      "INSERT INTO lab_migration(version,checksum) VALUES (1,'" + checksum + "');",
      "CREATE USER '" + user + "'@'%' IDENTIFIED BY '" + password + "';",
      "GRANT SELECT, INSERT, UPDATE ON " + schema + ".lab_owner TO '" + user + "'@'%';",
      "GRANT SELECT, INSERT, DELETE ON " + schema + ".lab_turn TO '" + user + "'@'%';",
    ].join('\n'));
  }
  verifyDatabase();
}

function backupFiles(id) {
  assert(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id), 'Expected backup UUID');
  const folder = path.join(directory, 'backup-' + id);
  return { folder, file: path.join(folder, 'lab.sql'), receipt: path.join(folder, 'receipt.json') };
}

export function backup() {
  const { source, current } = verifyDatabase();
  const before = digestRows(query(source.id, inventory), current);
  const id = randomUUID();
  const { folder, file, receipt } = backupFiles(id);
  fs.mkdirSync(folder, { mode: 0o700 });
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    run('docker', ['exec', source.id, 'sh', '-ec',
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump --user=root --single-transaction --quick --hex-blob ' +
      '--set-gtid-purged=OFF --no-tablespaces --skip-add-drop-table --databases ' + schema],
    { stdio: ['ignore', fd, 'pipe'], timeout: 120000 });
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  assert.deepEqual(query(source.id, 'USE ' + schema + '; ' + counts).split('\t'), current, 'Data changed, repeat backup');
  assert(digestRows(query(source.id, inventory), current) === before, 'Lab data changed, repeat backup');
  fs.writeFileSync(receipt, JSON.stringify({ id, schema, image: source.image, current, hash: hash(fs.readFileSync(file)),
    inventoryVersion: 1, inventory: before }),
    { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ backupId: id, owners: Number(current[0]), turns: Number(current[1]),
    evidence: 'row-digest-v1' }));
}

export async function verifyRestore(id) {
  const source = mysql();
  const { folder, file, receipt } = backupFiles(id);
  assert(fs.lstatSync(folder).isDirectory() && [file, receipt].every(name => {
    const stat = fs.lstatSync(name);
    return stat.isFile() && stat.nlink === 1;
  }));
  const saved = readJson(receipt);
  assert(saved.id === id && saved.schema === schema && saved.hash === hash(fs.readFileSync(file)));
  assert(saved.image === source.image && /^sha256:[a-f0-9]{64}$/.test(saved.image));
  const dest = run('docker', ['run', '-d', '--rm', '--network', 'none', '--cpus', '1', '--memory', '1536m',
    '--tmpfs', '/var/lib/mysql:rw,nosuid,nodev',
    '-e', 'MYSQL_ROOT_PASSWORD', saved.image, '--skip-networking', '--event-scheduler=OFF'],
  { env: { ...process.env, MYSQL_ROOT_PASSWORD: randomBytes(32).toString('hex') } });
  assert(/^[a-f0-9]{64}$/.test(dest));
  try {
    const deadline = Date.now() + 120000;
    for (;;) {
      try {
        if (docker('exec', dest, 'cat', '/proc/1/comm') === 'mysqld' && query(dest, 'SELECT 1') === '1') break;
      } catch { /* Temporary server is still starting. */ }
      assert(Date.now() < deadline, 'Isolated MySQL readiness timeout');
      await wait(1000);
    }
    query(dest, fs.readFileSync(file));
    assert.deepEqual(query(dest, 'USE ' + schema + '; ' + counts).split('\t'), saved.current);
    const result = query(dest, 'USE ' + schema + '; CHECK TABLE lab_migration, lab_owner, lab_turn').split(/\r?\n/);
    assert(result.length === 3 && result.every(line => line.endsWith('\tstatus\tOK')));
    const evidence = verifyInventory(saved, digestRows(query(dest, inventory), saved.current));
    console.log(JSON.stringify({ verified: id, tables: result.length, turns: Number(saved.current[1]), evidence }));
  } finally { docker('rm', '-f', dest); }
}
