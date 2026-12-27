// Aggregate evidence for the two synthetic reading fixtures only. No raw responses, identifiers or cross-schema queries.
import { join } from 'node:path'
import { readFileSync, lstatSync } from 'node:fs'
import assert from 'node:assert/strict'
import { root, checkDocker, containers, run, safeDirectory } from './windows/local.mjs'

assert(process.argv.length===2)
checkDocker()
const mysql = containers(['mysql']).mysql
assert(mysql.healthy)
function read(schema,query) {
  assert(['iam_service','assessment_service','learning_service'].includes(schema))
  return run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB --raw --default-character-set=utf8mb4 ' + schema],
    {input:'START TRANSACTION READ ONLY; '+query+'; COMMIT;'})
}
function aggregate(name) {
  const dir=join(root,'.runtime','local-accounts')
  safeDirectory(dir)
  const path=join(dir,name+'.registered')
  const stat=lstatSync(path)
  assert(stat.isFile()&&stat.size<=180&&stat.nlink===1)
  const identity=readFileSync(path,'utf8')
  assert(new RegExp('^lab-'+name+'-[a-f0-9]{10}@local[.]invalid$').test(identity))
  const scope=read('iam_service',"SELECT SHA2(principal_id,256) FROM iam_account WHERE identifier='"+identity+"' AND roles='learner'")
  assert(/^[a-f0-9]{64}$/.test(scope))
  const filter="tenant_id='platform' AND SHA2(principal_id,256)='"+scope+"'"
  const [positions,current,committed]=JSON.parse(read('learning_service',
    "SELECT JSON_ARRAY(COUNT(*),COALESCE(SUM(block_id='block-2'),0),COALESCE(SUM(revision),0)) FROM learning_local_reading_position WHERE "+filter))
  const unique=Number(read('learning_service','SELECT COUNT(*) FROM learning_local_reading_operation WHERE '+filter))
  assert.equal(unique,committed)
  const projected=Number(read('learning_service',`SELECT COUNT(DISTINCT resource_key) FROM b3_learning_interaction
      WHERE ${filter} AND status='ACCEPTED' AND payload_json->>'$.contentCode' LIKE 'lab.practice.workbook.%'
        AND result_json->>'$.mistakeStatus' IS NOT NULL`))
  const mistakes=Number(read('assessment_service',`SELECT COUNT(DISTINCT m.item_id)
      FROM assessment_mistake m JOIN b10_assessment_session s
        ON s.tenant_id=m.tenant_id AND s.principal_id=m.subject_id
        AND s.items_json->>'$[0].itemId'=CAST(m.item_id AS CHAR)
      WHERE m.tenant_id='platform' AND SHA2(m.subject_id,256)='${scope}' AND s.mode='PRACTICE'
        AND s.content_code LIKE 'lab.practice.workbook.%' AND s.status='ASSESSED'`))
  const [words,removed]=JSON.parse(read('learning_service',
    "SELECT JSON_ARRAY(COUNT(*),COALESCE(SUM(collection_status='REMOVED'),0)) FROM b25_learning_library_entry WHERE "+
      filter+" AND item_type='VOCAB' AND source_type='READING' AND item_id REGEXP '^lv_[a-f0-9]{32}$'"))
  const [reports,pins,levels,correct,incorrect,signals]=JSON.parse(read('assessment_service',`
    SELECT JSON_ARRAY(COUNT(*),COALESCE(SUM(JSON_LENGTH(s.items_json)=1 AND a.item_count=1
          AND s.owner_snapshot_ref=CONCAT('snap_reading_',s.content_version_id)),0),
          COUNT(DISTINCT SUBSTRING_INDEX(s.content_code,'.',4)),COALESCE(SUM(r.score_bucket='FULL'),0),
          COALESCE(SUM(r.score_bucket='ZERO'),0),COALESCE(SUM(r.mastery_signal<>'NO_SIGNAL'),0))
    FROM b10_assessment_session s
      JOIN b10_assessment_attempt a ON a.tenant_id=s.tenant_id AND a.principal_id=s.principal_id
        AND a.session_id=s.session_id AND s.last_attempt_id=a.attempt_id
      JOIN b10_assessment_report r ON r.tenant_id=a.tenant_id AND r.principal_id=a.principal_id
        AND r.report_id=s.last_report_id AND r.attempt_id=a.attempt_id
    WHERE s.tenant_id='platform' AND SHA2(s.principal_id,256)='${scope}' AND s.mode='PRACTICE'
      AND s.content_code LIKE 'lab.practice.workbook.%' AND s.status='ASSESSED'
      AND a.status='ASSESSED' AND r.status='READY'`))
  assert(reports===pins&&reports===correct+incorrect)
  return {positions,current,committed,words,removed,reports,pins,levels,correct,incorrect,signals,mistakes,projected}
}
try {
  const learner=aggregate('reading-qa'), peer=aggregate('reading-peer')
  assert(Object.values(peer).every(n=>n===0))
  console.log(JSON.stringify({learner,peer,isolated:true}))
  assert(learner.positions>=11 && learner.current===learner.positions && learner.words===1 && learner.removed===1
    && learner.reports>=18 && learner.levels===6 && learner.correct>0 && learner.incorrect>0
    && learner.mistakes>0 && learner.projected===learner.mistakes && learner.signals===learner.reports)
} catch(err) {
  console.error(JSON.stringify({result:'FAIL',error:err.name,line:err.stack?.match(/local-reading-evidence[.]mjs:(\d+)/)?.[1]}))
  process.exitCode=1
}
