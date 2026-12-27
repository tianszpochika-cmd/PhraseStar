// Isolated principal and two purpose-built topics; no implicit consumer of a shared backlog.
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {localClient} from './local-learner.mjs'
import {containers,checkDocker,docker,local,run,safeDirectory} from './windows/local.mjs'
const [action,id]=process.argv.slice(2)
assert((action==='--prepare' && !id)||(['--check','--complete','--replay'].includes(action)&&/^[a-f0-9]{16}$/.test(id)))
checkDocker()
const {mysql,kafka}=containers(['mysql','kafka'])
assert(mysql.healthy && kafka.healthy)
safeDirectory(local)
const key=id??randomBytes(8).toString('hex')
const alias='bonus-'+key
const topic='local.phrasestar.completion.'+key
const marker=join(local,'completion-'+key+'.json')
const sha=v=>createHash('sha256').update(v).digest('hex')
const sql=(db,command)=>docker('exec',mysql.id,'sh','-ec',
 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB "$1" -e "$2"','--',db,command)
const summary='/gamification/me/summary'
const client=localClient()
let stage='fixture'
try {
  if(action==='--prepare') {
    const result=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'5'],{timeout:180000}))
    assert(result.result==='PASS'&&result.tasks>0)
  }
  await client.start(alias)
  const owner=sha((await client.call('GET','/iam/principal/me')).principalId)
  stage='summary'
  const view=await client.call('GET',summary)
  assert.equal(sha(view.subjectRef),owner)
  if(action==='--prepare') {
    assert.equal(view.serverScore,0)
    const todo=(await client.call('GET','/learning/today')).items.filter(t=>t.arrangement==='DUE')
    assert(todo.length>0 && todo.every(t=>t.practiceRef?.contentCode.startsWith('lab.practice.')))
    stage='new topics'
    for (const t of [topic,topic+'.dlq']) docker('exec',kafka.id,'/opt/kafka/bin/kafka-topics.sh','--bootstrap-server',
      '127.0.0.1:19092','--create','--topic',t,'--partitions','1','--replication-factor','1','--config','retention.ms=604800000')
    writeFileSync(marker,JSON.stringify({owner,key,items:todo.length}),{flag:'wx',mode:0o600})
    console.log(JSON.stringify({result:'PASS',key,items:todo.length,topics:2}))
  } else {
    const scope=JSON.parse(readFileSync(marker,'utf8'))
    assert.equal(owner,scope.owner)
    assert.equal(scope.key,key)
    if(action==='--complete') {
      stage='complete'
      const progress=JSON.parse(run(process.execPath,['scripts/dev/local-today.mjs',alias],{timeout:180000}))
      assert.equal(progress.result,'PASS')
      assert.equal(progress.confirmedToday,scope.items)
    }
    const filter="dedupe_key LIKE 'practice-"+key+"-%'"
    const end=Date.now()+60000
    stage='delivery'
    let after
    do {
      after=await client.call('GET',summary)
      if(after.serverScore===15*scope.items)break
      await new Promise(resolve=>setTimeout(resolve,2000))
    }while(Date.now()<end)
    const checks=sql('learning_service',"SELECT COUNT(*),COUNT(DISTINCT event_id),SUM(status='PUBLISHED'),SUM(SHA2(principal_id,256)='"+owner+"'),SUM(JSON_LENGTH(payload_json)=11) FROM learning_local_completion_outbox WHERE "+filter).split('\t').map(Number)
    assert.deepEqual(checks,Array(5).fill(scope.items))
    assert.equal(after.serverScore,15*scope.items)
    assert.equal(sha(after.subjectRef),owner)
    assert.ok(after.streakDays>=1)
    const events=sql('learning_service',"SELECT event_id FROM learning_local_completion_outbox WHERE "+filter+" ORDER BY event_id")
    const mask="SHA2(subject_id,256)='"+owner+"'"
    assert.equal(events,sql('gamification_service',"SELECT event_id FROM gamification_event_record WHERE "+mask+" ORDER BY event_id"))
    for(const [table,value] of [['xp_ledger',15],['coin_ledger',1]]) {
      const entries=sql('gamification_service',"SELECT source_event_id FROM "+table+" WHERE "+mask+" AND delta="+value+" ORDER BY source_event_id")
      assert.equal(entries,events)
      assert.equal(+sql('gamification_service',"SELECT SUM(delta) FROM "+table+" WHERE "+mask),value*scope.items)
    }
    let offset
    if(action==='--replay') {
      stage='isolated delivery replay'
      const group=topic+'.consumer'
      const offsets=()=>{
        const lines=docker('exec',kafka.id,'/opt/kafka/bin/kafka-consumer-groups.sh','--bootstrap-server',
          '127.0.0.1:19092','--describe','--group',group).split(/\r?\n/)
          .map(line=>line.trim().split(/\s+/)).filter(fields=>fields[0]===group&&fields[1]===topic)
        assert(lines.length===1 && lines[0][2]==='0' && /^\d+$/.test(lines[0][3]) && /^\d+$/.test(lines[0][4]))
        return {current:Number(lines[0][3]),end:Number(lines[0][4])}
      }
      const before=offsets()
      assert.equal(before.current,before.end)
      assert.ok(before.current>=scope.items)
      const replay=sql('learning_service',"SELECT event_id,event_name,schema_version,event_version,dedupe_key,request_id,trace_id,aggregate_id,payload_json FROM learning_local_completion_outbox WHERE "+
        filter+" AND status='PUBLISHED' AND SHA2(principal_id,256)='"+owner+"' ORDER BY event_id LIMIT 1")
      const columns=replay.split('\t')
      assert(columns.length===9 && columns[1]==='learning.task.completed.v2' && columns[4]===columns[7])
      const payload=JSON.parse(columns[8])
      assert(sha(payload.subjectRef)===owner && payload.rootEventId===columns[0])
      const names=['eventId','eventName','schemaVersion','eventVersion','dedupeKey','requestId','traceId']
      const headers=names.map((name,i)=>{
        assert(/^[A-Za-z0-9._:-]+$/.test(columns[i]))
        return name+':'+columns[i]
      }).join(',')
      const input=headers+'\t'+columns[7]+'\t'+columns[8]+'\n'
      run('docker',['exec','-i',kafka.id,'/opt/kafka/bin/kafka-console-producer.sh','--bootstrap-server','127.0.0.1:19092',
        '--topic',topic,'--property','parse.headers=true','--property','parse.key=true'],{input})
      for(let i=0;i<6;i++) {
        offset=offsets()
        if(offset.current===before.current+1&&offset.current===offset.end)break
        await new Promise(resolve=>setTimeout(resolve,1000))
      }
      assert.deepEqual(offset,{current:before.current+1,end:before.end+1})
      const dlq=docker('exec',kafka.id,'/opt/kafka/bin/kafka-get-offsets.sh','--bootstrap-server','127.0.0.1:19092',
        '--topic',topic+'.dlq','--time','-1')
      assert.equal(dlq,topic+'.dlq:0:0')
      const reread=await client.call('GET',summary)
      assert.equal(reread.serverScore,after.serverScore)
      for(const table of ['gamification_event_record','xp_ledger','coin_ledger']) {
        assert.equal(+sql('gamification_service',"SELECT COUNT(*) FROM "+table+" WHERE "+mask),scope.items)
      }
    }
    console.log(JSON.stringify({result:'PASS',items:scope.items,events:checks[0],xp:after.serverScore,streak:after.streakDays,offset}))
  }
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',stage,key,name:error.name,status:client.calls.at(-1)?.status,
    line:error.stack?.split('\n').find(l=>l.includes('local-practice-rewards.mjs:'))}))
  process.exitCode=1
} finally {await client.finish()}
