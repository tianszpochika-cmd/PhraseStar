// One empty topic per approved reminder owner. Never adopts an old topic.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDirectory, readRun } from './local-curriculum-fixtures.mjs';
import { checkDocker, containers, docker } from './windows/local.mjs';
const [id] = process.argv.slice(2);
const root = runDirectory(id);
const target = join(root,'transport.txt');
if (existsSync(target) || readFileSync(join(root,'repair-only.txt'),'utf8').trim() !== 'D0,D1,D7') {
  throw new Error('Requires a new local reminder run');
}
checkDocker();
const {kafka} = containers(['kafka']);
if (!kafka?.healthy) throw new Error('Kafka unavailable');
const run = randomBytes(8).toString('hex');
const topics = readRun(id).map((_,index) => 'local.phrasestar.reminders.' + run + '.' + index);
for (const topic of topics) docker('exec',kafka.id,'/opt/kafka/bin/kafka-topics.sh',
  '--bootstrap-server','127.0.0.1:19092','--create','--topic',topic,'--partitions','1',
  '--replication-factor','1','--config','retention.ms=86400000');
writeFileSync(target,run + '\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({run,topics}));
