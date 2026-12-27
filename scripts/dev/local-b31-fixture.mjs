// B31's historical compatibility assertions require B25 owner fixtures. Install only
// in a new scratch schema; the current service schemas and app accounts are untouched.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkDocker,containers,run } from './windows/local.mjs';
checkDocker();
const mysql=containers(['mysql']).mysql;
assert.ok(mysql?.healthy);
const suffix=randomBytes(8).toString('hex'), user='b31_'+suffix, schema='fixture_b31_'+suffix;
const password=randomBytes(24).toString('hex');
const admin=input=>run('docker',['exec','-i',mysql.id,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B'],{input});
const seed=readFileSync('database/mysql/seeds/dev/V0023__b25-phase1.sql','utf8');
const ddl=readFileSync('database/mysql/migrations/V0023__create_phase1_real_data_b25.sql','utf8');
assert.ok(!/^\s*(?:USE|DROP|TRUNCATE|DELETE|GRANT|REVOKE)\s/im.test(ddl+'\n'+seed));
admin("CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"+
  "CREATE USER '"+user+"'@'%' IDENTIFIED BY '"+password+"';");
try {
  admin("GRANT CREATE, ALTER, INDEX, REFERENCES, SELECT, INSERT, UPDATE ON "+schema+".* TO '"+user+"'@'%';");
  const env={...process.env,MYSQL_PWD:password,MYSQL_DATABASE:schema,MYSQL_USER:user,MYSQL_PASSWORD:password,
    MYSQL_RUNTIME_MODE:'docker',MYSQL_COMPOSE_FILE:'infra/docker/docker-compose.dev.yml',MYSQL_COMPOSE_SERVICE:'mysql',
    B31_RUNTIME:'1',B6_E2E_BASE_URL:'http://127.0.0.1:18180'};
  run('docker',['exec','-i','-e','MYSQL_PWD',mysql.id,'mysql','-h127.0.0.1','-u'+user,
    '--default-character-set=utf8mb4',schema],{env,input:ddl+'\n'+seed+'\n'+seed});
  const result=spawnSync(process.execPath,['--test','tests/b31/b31-real-data.test.mjs','tests/e2e/b6/b6-core-paths.test.mjs'],
    {windowsHide:true,env,encoding:'utf8',timeout:180000});
  const lines=(result.stdout??'').split(/\r?\n/).filter(line=>/^(?:not ok |# (?:pass|fail|skipped) )/.test(line));
  console.log(lines.join('\n'));
  assert.ok(result.status===0 && lines.includes('# pass 8') && lines.includes('# skipped 0'));
} finally {
  admin("ALTER USER '"+user+"'@'%' ACCOUNT LOCK;");
  console.log(JSON.stringify({schema,fixture:'B25',accountLocked:true}));
}
