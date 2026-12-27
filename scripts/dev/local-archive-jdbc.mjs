// The isolated fixture is created empty. Never drop or reset an existing database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { checkDocker, containers, run } from './windows/local.mjs';
checkDocker();
const mysql = containers(['mysql']).mysql;
assert.ok(mysql?.healthy);
const salt=randomBytes(8).toString('hex');
const schema='learning_archive_test_'+salt, user='archive_'+salt;
const password=randomBytes(28).toString('hex');
const sql=input=>run('docker',['exec','-i',mysql.id,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B'],{input});
sql("CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"+
  "CREATE USER '"+user+"'@'%' IDENTIFIED BY '"+password+"';");
try {
  sql("GRANT ALL ON "+schema+".* TO '"+user+"'@'%';");
  const windows=process.platform==='win32';
  const result=spawnSync(windows?'mvn.cmd':'mvn',['-o','-f','services/learning-service/pom.xml',
    '-Dlearning.archive.integration=true','-Dtest=DailyArchiveJdbcTest,PracticeActivityTest','test'],{
    shell:windows,windowsHide:true,stdio:'inherit',timeout:180000,env:{...process.env,
      LEARNING_ARCHIVE_TEST_SCHEMA:schema,LEARNING_ARCHIVE_TEST_USER:user,LEARNING_ARCHIVE_TEST_PASSWORD:password}});
  if(result.status!==0)process.exitCode=1;
} finally {
  sql("ALTER USER '"+user+"'@'%' ACCOUNT LOCK;");
  console.log(JSON.stringify({schema,isolated:true,accountLocked:true}));
}
