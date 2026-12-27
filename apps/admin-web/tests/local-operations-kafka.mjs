// L17-05. A single test-owned broker and fresh event. No host mounts, broker URL, existing topic,
// arbitrary command, historical events or user input can enter the drill.
import assert from 'node:assert/strict'
import { randomBytes,randomUUID,createHash } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { checkDocker,containers,root,run,readJson } from '../../../scripts/dev/windows/local.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
checkDocker()
const mysql = containers(['mysql']).mysql
assert.ok(mysql?.healthy)
const {retry,dlq} = readJson(join(root,'config/b26-event-runtime.json')).consumerReliability
assert.ok(retry.maxAttempts===5 && retry.bounded && retry.retryableFailureCodes.includes('TEMPORARY_UNAVAILABLE'))
const image = readJson(join(root,'config/local-services.json')).services.kafka.image
const aliases = ['ops-maker','ops-reviewer','ops-runner']
const actors = aliases.map(() => localClient())
const [maker,reviewer,runner] = actors
const risk = '/admin/ops/local-lab', recovery = '/admin/recovery/local-lab'
const sandbox = 'local.ops.' + randomUUID()
const source = sandbox+'.sample', letters = sandbox+'.failures'
const timestamp = () => new Date().toISOString()
const checksum = value => createHash('sha256').update(value).digest('hex').slice(0,16)
const sql = (db,input) => run('docker',['exec','-i',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 ' + db],{input})
let stage = 'setup'

async function startBroker(drill) {
  const env = {
    CLUSTER_ID:randomBytes(16).toString('base64url'),KAFKA_NODE_ID:'1',KAFKA_PROCESS_ROLES:'broker,controller',
    KAFKA_CONTROLLER_QUORUM_VOTERS:'1@127.0.0.1:9093',
    KAFKA_LISTENERS:'PLAINTEXT://127.0.0.1:9092,CONTROLLER://127.0.0.1:9093',
    KAFKA_ADVERTISED_LISTENERS:'PLAINTEXT://127.0.0.1:9092',
    KAFKA_LISTENER_SECURITY_PROTOCOL_MAP:'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT',
    KAFKA_CONTROLLER_LISTENER_NAMES:'CONTROLLER',KAFKA_INTER_BROKER_LISTENER_NAME:'PLAINTEXT',
    KAFKA_AUTO_CREATE_TOPICS_ENABLE:'false',KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR:'1',
    KAFKA_LOG_DIRS:'/tmp/ops-drill'
  }
  const id = run('docker',['run','--rm','--pull=never','-d','--network','none','--tmpfs',
    '/tmp/ops-drill:rw,nosuid,nodev,mode=1777',...Object.entries(env).flatMap(([k,v]) => ['-e',k+'='+v]),image])
  assert.match(id,/^[a-f0-9]{64}$/)
  const kafka = (cli,args,input) => run('docker',['exec','-i',id,'/opt/kafka/bin/kafka-'+cli+'.sh',
    '--bootstrap-server','127.0.0.1:9092',...args],{input,timeout:35000})
  try {
    const info = JSON.parse(run('docker',['inspect',id]))[0]
    assert.equal(info.HostConfig.NetworkMode,'none')
    assert.equal(Object.keys(info.HostConfig.PortBindings??{}).length,0)
    assert.ok(!info.Mounts.some(row => row.Type==='bind'))
    const until = Date.now()+90000
    for (;;) {
      try { kafka('topics',['--list']); break }
      catch { assert.ok(Date.now()<until); await wait(1500) }
    }
    for (const topic of [source,letters]) {
      kafka('topics',['--create','--topic',topic,'--partitions','1','--replication-factor','1'])
    }
    return await drill({
      send(topic,rows) {
        assert.ok([source,letters].includes(topic))
        kafka('console-producer',['--topic',topic,'--property','parse.key=true'],
          rows.map(item => item.aggregateId + '\t' + JSON.stringify(item) + '\n').join(''))
      },
      read(topic,count) {
        assert.ok([source,letters].includes(topic))
        const result = kafka('console-consumer',['--topic',topic,'--partition','0','--offset','earliest',
          '--max-messages',String(count),'--timeout-ms','12000','--property','print.key=true'])
        const rows = result.trim().split(/\r?\n/).map(line => {
          const [key,data] = line.split('\t')
          const body = JSON.parse(data)
          assert.equal(key,body.aggregateId)
          return body
        })
        assert.equal(rows.length,count)
        return rows
      }
    })
  } finally { run('docker',['rm','-f',id]) }
}

async function exercise(broker) {
  stage = 'auth'
  for (const [i,alias] of aliases.entries()) await actors[i].start(alias)
  stage = 'new-case'
  const file = {action:'FILE'}
  await reviewer.call('POST',risk,file,[403])
  const key = randomUUID()
  const opened = await maker.call('POST',risk,file,[200],key)
  const {caseId,eventId,traceId} = opened
  assert.match(caseId,/^rsk_[a-f0-9]{32}$/)
  assert.match(eventId,/^[a-f0-9-]{36}$/)
  assert.match(traceId,/^[a-f0-9]{32}$/)
  assert.deepEqual(await maker.call('POST',risk,file,[200],key),opened)
  await maker.call('POST',risk,{action:'TRIAGE',caseId},[409],key)
  await maker.call('POST',risk,{action:'CLOSE',caseId},[409])
  await maker.call('POST',recovery,{action:'REQUEST_REPLAY',caseId},[409])
  for(const action of ['TRIAGE','ISOLATE','ESCALATE','CLOSE']) {
    stage = action
    await maker.call('POST',risk,{action,caseId})
  }
  const closed = (await maker.call('GET',risk+'?caseId='+caseId)).cases[0]
  assert.ok(closed.isolated && closed.state==='CLOSED')
  assert.equal(closed.eventId,eventId)
  assert.equal(closed.traceId,traceId)
  assert.equal(+sql('admin_ops_service',"SELECT COUNT(*) FROM admin_audit_record WHERE trace_id='"+traceId+
    "' AND operation LIKE 'RISK_%';"),5)

  stage = 'test-publish'
  const fact = {eventId,traceId,aggregateId:caseId,occurredAt:opened.openedAt,schemaVersion:'1.0.0',
    requestId:'local-'+randomUUID(),dedupeKey:'local-'+eventId,eventName:'local.sample.closed',synthetic:true}
  broker.send(source,[fact])
  const [original] = broker.read(source,1)
  assert.deepEqual(original,fact)
  stage = 'injected-transient-failure'
  let failures = 0
  const localConsumer = async (input,permit) => {
    assert.deepEqual(input,fact)
    if (!permit) throw new Error('TEMPORARY_UNAVAILABLE')
    return runner.call('POST',recovery,{action:'APPLY',jobId:permit,eventId:input.eventId,traceId:input.traceId})
  }
  for(let i=0;i<retry.maxAttempts;i++) {
    if (i>0) await wait(Math.min(retry.maxDelayMs,retry.baseDelayMs*2**(i-1)+Math.floor(Math.random()*200)))
    await assert.rejects(localConsumer(original),/TEMPORARY_UNAVAILABLE/)
    failures++
  }
  const dead = {...original,originalTopic:source,consumerGroup:sandbox+'.one',failureCode:'TEMPORARY_UNAVAILABLE',
    attempt:failures,failedAt:timestamp(),recoveryState:'REQUESTED'}
  assert.ok([...dlq.requiredOriginalFields,...dlq.requiredFailureFields].every(k => Object.hasOwn(dead,k)))
  broker.send(letters,[dead])
  const [letter] = broker.read(letters,1)
  assert.deepEqual(letter,dead)
  stage='sealed-approval'
  const replays = []
  const permits = []
  for (const attempt of [1,2]) {
    const {task} = await maker.call('POST',recovery,{action:'REQUEST_REPLAY',caseId})
    const {jobId} = task
    assert.equal(task.status,'REQUESTED')
    await runner.call('POST',recovery,{action:'EXECUTE',jobId},[409])
    await maker.call('POST',recovery,{action:'APPROVE',jobId},[403])
    await reviewer.call('POST',recovery,{action:'APPROVE',jobId})
    const {task:permit} = await runner.call('POST',recovery,{action:'EXECUTE',jobId})
    assert.equal(permit.status,'EXECUTED')
    assert.ok(permit.eventId===letter.eventId && permit.traceId===letter.traceId && permit.caseId===letter.aggregateId)
    await runner.call('POST',recovery,{action:'APPLY',jobId,eventId,traceId:'f'.repeat(32)},[409])
    replays.push(Object.fromEntries(Object.keys(fact).map(k => [k,letter[k]])))
    permits.push(jobId)
    assert.equal(permits.length,attempt)
  }
  assert.notEqual(permits[0],permits[1])
  stage='republish-in-sandbox'
  broker.send(source,replays)
  const records = broker.read(source,3)
  assert.deepEqual(records,[fact,fact,fact])
  const receipts = await Promise.all(permits.map((permit,index) => localConsumer(records[index+1],permit)))
  assert.equal(receipts.filter(r => r.duplicate).length,1)
  assert.ok(receipts.every(r => r.task.effect==='APPLIED'))
  stage='compensation'
  const outcomes = await Promise.all(permits.map(jobId => runner.call('POST',recovery,{action:'COMPENSATE',jobId,eventId,traceId})))
  assert.equal(outcomes.filter(r => r.duplicate).length,1)
  assert.ok(outcomes.every(r => r.task.effect==='COMPENSATED'))
  assert.equal(+sql('workflow_service',"SELECT COUNT(*) FROM workflow_local_ops_effect WHERE event_id='"+eventId+
    "' AND trace_id='"+traceId+"' AND case_id='"+caseId+"' AND compensated_at IS NOT NULL;"),1)
  assert.equal(+sql('workflow_service',"SELECT COUNT(*) FROM workflow_local_ops_task WHERE event_id='"+eventId+
    "' AND status='EXECUTED' AND runner_hash<>reviewer_hash AND maker_hash<>reviewer_hash AND maker_hash<>runner_hash;"),2)
  return {traceDigest:checksum(traceId),failures,deadLetters:1,replays:2,authRejected:403,unapproved:409,
    effects:1,duplicates:1,compensations:1,adminAuditEntries:5}
}

try {
  const facts = await startBroker(exercise)
  console.log(JSON.stringify({result:'PASS',scope:'isolated-new-kafka',...facts}))
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',stage,calls:actors.map(actor => actor.calls.at(-1)?.status),
    error:error.name,line:error.stack?.split('\n').find(s => s.includes('local-operations-kafka.mjs:'))}))
  process.exitCode=1
} finally {
  const closed = await Promise.allSettled(actors.map(actor => actor.finish()))
  if (closed.some(r => r.status==='rejected')) process.exitCode=1
}
