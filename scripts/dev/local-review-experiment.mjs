// ADR-0037. No shared consumers, production data sources, or historical records.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { checkDocker, containers, docker, readJson, root, run } from './windows/local.mjs';

const flags = process.argv.slice(2);
if (flags.some(f => f !== '--compiled')) throw new Error('Unknown argument');
const ports = readJson(join(root,'config/local-ports.json'));
if (ports.host !== '127.0.0.1' || ports.services.mysql.port !== 13306 || ports.services.kafka.port !== 19092) {
  throw new Error('Expected registered local MySQL and Kafka');
}
checkDocker();
const {mysql, kafka} = containers(['mysql','kafka']);
if (!mysql?.healthy || !kafka?.healthy) throw new Error('Local MySQL and Kafka must already be running');
run(process.execPath,['scripts/contracts/local-review-check.mjs']);
if (!flags.includes('--compiled')) {
  run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "mvn --offline -f services/learning-service/pom.xml test-compile dependency:build-classpath '-Dmdep.outputFile=target/local-review-classpath.txt'; exit $LASTEXITCODE"],{timeout:180000});
  run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    'mvn --offline -f services/notification-service/pom.xml test-compile; exit $LASTEXITCODE'],{timeout:180000});
}
const cp = ['services/learning-service/target/classes', 'services/notification-service/target/classes',
  readFileSync(join(root,'services/learning-service/target/local-review-classpath.txt'),'utf8').trim()].join(delimiter);
const output = 'services/learning-service/target/test-classes';
if(!existsSync(output)) throw new Error('Missing compiled service tests');
run('javac',['--release','25','-encoding','UTF-8','-cp',cp,'-d',output,'scripts/dev/LocalReviewExperiment.java']);

const nonce = randomBytes(8).toString('hex');
const topic = 'local.phrasestar.review.' + nonce;
const env = {...process.env, LOCAL_REVIEW_RUN:nonce};
const created = [];
function sql(command) {
  return run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names'],
    {input:command + ';\n'});
}
try {
  for (const domain of ['learning', 'notification']) {
    const schema = domain + '_review_test_' + nonce;
    const user = 'rev_' + domain[0] + '_' + nonce;
    const password = randomBytes(22).toString('hex') + 'Aa8!';
    env['LOCAL_REVIEW_' + domain.toUpperCase() + '_USER'] = user;
    env['LOCAL_REVIEW_' + domain.toUpperCase() + '_PASSWORD'] = password;
    sql('CREATE DATABASE ' + schema + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    sql("CREATE USER '" + user + "'@'%' IDENTIFIED BY '" + password + "'");
    created.push(user);
    sql('GRANT ALL ON ' + schema + ".* TO '" + user + "'@'%'");
  }
  // No --if-not-exists. Refuse any collision. Only a new one-partition topic
  // can be assigned, and its beginning/end offsets are checked by the harness.
  docker('exec',kafka.id,'/opt/kafka/bin/kafka-topics.sh','--bootstrap-server','127.0.0.1:19092',
    '--create','--topic',topic,'--partitions','1','--replication-factor','1','--config','retention.ms=3600000');
  console.log(JSON.stringify({run:nonce,topic,group:'local.phrasestar.notify.'+nonce}));
  const result = spawnSync('java',['-cp',output + delimiter + cp,'LocalReviewExperiment'],{
    cwd:root,env,encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:4*1024*1024});
  const raw = String(result.stdout || '') + '\n' + String(result.stderr || '');
  const marker = raw.split(/\r?\n/).find(line => line.startsWith('REVIEW_OK run=' + nonce));
  if (result.status !== 0 || !marker) {
    // Do not dump third-party JDBC errors or host environment details.
    const traces = raw.split(/\r?\n/).filter(line =>
      line.startsWith('Exception in thread') || line.startsWith('Caused by:') || line.includes('LocalReview')
      || line.includes('com.englishflow.')).slice(0,16).map(line => {
      const match = line.match(/(?:[a-zA-Z0-9_.]+(?:Exception|Error)|(?:\w+\.java):\d+)/);
      return match?.[0] || '';
    }).filter(Boolean);
    const failure = raw.match(/AssertionError: ([a-zA-Z -]{1,65})(?:\r?\n|$)/)?.[1];
    console.error(JSON.stringify({result:'FAIL',run:nonce,code:result.status,error:result.error?.code,traces,failure,
      fingerprint:createHash('sha256').update(raw).digest('hex').slice(0,12)}));
    process.exitCode=1;
  } else console.log(marker);
} finally {
  for (const user of created) sql("ALTER USER '" + user + "'@'%' ACCOUNT LOCK");
}
