// Read-only after the two accounts of a completed notification experiment.
// Never send a record or seek any consumer. Only inspect this run's exact groups.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { runDirectory, readRun } from './local-curriculum-fixtures.mjs';
import { checkDocker, containers, docker } from './windows/local.mjs';
import assert from 'node:assert/strict';

const [id] = process.argv.slice(2);
const directory = runDirectory(id);
const nonce = readFileSync(join(directory,'transport.txt'),'utf8').trim();
assert.match(nonce,/^[0-9a-f]{16}$/);
assert.equal(readFileSync(join(directory,'repair-only.txt'),'utf8').trim(),'D0,D1,D7');
const actors = readRun(id);
const hashes = actors.map(a => "'" + a.owner + "'").join(',');
checkDocker();
const {mysql,kafka} = containers(['mysql','kafka']);
assert(mysql?.healthy && kafka?.healthy);

function counts(schema, query) {
  assert.match(query,/^SELECT /);
  return docker('exec',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --skip-column-names "$1" -e "$2"','--',schema,query)
    .split('\t').map(Number);
}
const [published,queues,owners,rawIds,privateFields] = counts('learning_service',
  "SELECT COUNT(*),COUNT(DISTINCT queue_item_id),COUNT(DISTINCT principal_id),"
  + "SUM(LOCATE(principal_id,CAST(event_json AS CHAR))>0),"
  + "SUM(CAST(event_json AS CHAR) REGEXP 'password|identifier|Bearer |answerRule|stem|refreshToken|accessToken') "
  + "FROM learning_local_review_outbox WHERE status='PUBLISHED' AND run_id='" + nonce + "'"
  + " AND SHA2(principal_id,256) IN (" + hashes + ")");
assert.deepEqual([published,queues,owners,rawIds,privateFields],[2,2,2,0,0]);
const [messages,read,withdrawn,recipients] = counts('notification_service',
  "SELECT COUNT(*),SUM(m.notification_status='READ'),SUM(d.decision='DECLINED'),COUNT(DISTINCT d.principal_id) "
  + "FROM notification_local_review_delivery d JOIN notification_message m ON m.notification_id=d.notification_id "
  + "AND m.subject_id=d.principal_id AND m.tenant_id=d.tenant_id WHERE d.run_id='" + nonce + "'"
  + " AND SHA2(d.principal_id,256) IN (" + hashes + ")");
assert.deepEqual([messages,read,withdrawn,recipients],[2,2,2,2]);
const [ready,denied,seen] = counts('notification_service',
  "SELECT SUM(outcome='READY'),SUM(outcome='DECLINED'),COUNT(DISTINCT IF(next_offset=1,principal_id,NULL))"
  + " FROM notification_local_review_refresh WHERE run_id='" + nonce + "' AND SHA2(principal_id,256) IN (" + hashes + ")");
assert(ready>=4 && denied>=2 && seen===2);
const offsets=[];
for (let i=0;i<actors.length;i++) {
  const group = 'local.phrasestar.inbox.' + nonce + '.' + i;
  const topic = 'local.phrasestar.reminders.' + nonce + '.' + i;
  const table = docker('exec',kafka.id,'/opt/kafka/bin/kafka-consumer-groups.sh','--bootstrap-server',
    '127.0.0.1:19092','--describe','--group',group);
  const lines = table.split(/\r?\n/).map(line=>line.trim().split(/\s+/)).filter(row=>row[0]===group);
  assert.equal(lines.length,1);
  const [membership,partition,current,end,lag] = lines[0].slice(1,6);
  assert.equal(membership,topic);
  assert.deepEqual([partition,current,end,lag].map(Number),[0,1,1,0]);
  offsets.push({ownerIndex:i,current:+current,end:+end,lag:+lag});
}
console.log(JSON.stringify({result:'PASS',published,queues,owners,rawIds,privateFields,messages,read,withdrawn,
  recipients,ready,denied,seen,offsets}));
