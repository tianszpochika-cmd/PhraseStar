// Final owner-scoped aggregate. No identity output or cross-service joins.
import assert from 'node:assert/strict'
import { readFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { checkDocker, containers, run, root, safeDirectory } from './windows/local.mjs'
assert.equal(process.argv.length,2)
checkDocker()
const mysql=containers(['mysql']).mysql
assert(mysql.healthy)
function read(schema,query) {
  assert(['iam_service','assessment_service','learning_service'].includes(schema))
  return run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB --raw --default-character-set=utf8mb4 '+schema],
    {input:'START TRANSACTION READ ONLY; '+query+'; COMMIT;'})
}
function checks(alias) {
  const dir=join(root,'.runtime','local-accounts')
  safeDirectory(dir)
  const path=join(dir,alias+'.registered')
  const f=lstatSync(path)
  assert(f.isFile() && f.nlink===1 && f.size<180)
  const identity=readFileSync(path,'utf8')
  assert(new RegExp('^lab-'+alias+'-[a-f0-9]{10}@local[.]invalid$').test(identity))
  const digest=read('iam_service',"SELECT SHA2(principal_id,256) FROM iam_account WHERE identifier='"+identity+"' AND roles='learner'")
  assert(/^[a-f0-9]{64}$/.test(digest))
  const guard="tenant_id='platform' AND SHA2(principal_id,256)='"+digest+"'"
  const aggregate=(fields,from)=>JSON.parse(read('assessment_service','SELECT JSON_ARRAY('+fields+') FROM '+from+' WHERE '+guard))
  const [revision,active]=aggregate("COALESCE(MAX(revision),0),COUNT(IF(phase<>'IDLE',1,NULL))",'assessment_local_grammar_state')
  const [operations,revisions,answers,correct,misses,reviewed]=aggregate(
    "COUNT(*),COUNT(DISTINCT revision),COUNT(correct),COUNT(IF(correct=1,1,NULL)),COUNT(error_category),COUNT(IF(review_mode=1 AND correct=1,1,NULL))",
    'assessment_local_grammar_operation')
  const [topics,kinds,levels,total,right,due]=aggregate(
    "COUNT(*),COUNT(DISTINCT SUBSTRING_INDEX(topic_code,'-',-1)),COUNT(DISTINCT LEFT(topic_code,2)),COALESCE(SUM(answered),0),COALESCE(SUM(correct),0),COUNT(next_due_ms)",
    'assessment_local_grammar_topic')
  const ordinaryPractice=Number(read('learning_service',"SELECT COUNT(*) FROM b3_learning_interaction WHERE "+guard+" AND action_code='VERIFIED_PRACTICE'"))
  const placement=Number(read('assessment_service',"SELECT COUNT(*) FROM b10_assessment_session WHERE "+guard+" AND mode='PRACTICE'"))
  assert(revision===operations&&revision===revisions&&total===answers&&right===correct&&correct+misses===answers)
  return {revision,active,operations,answers,correct,misses,reviewed,topics,kinds,levels,due,ordinaryPractice,b10Practice:placement}
}
try {
  const principal=checks('grammar-qa'), peer=checks('grammar-peer')
  console.log(JSON.stringify({principal,peer}))
  assert(Object.values(peer).every(n=>n===0))
  assert(!principal.active && principal.answers>=15 && principal.correct>=14 && principal.misses>=1
    && principal.reviewed>=1 && principal.kinds===6 && principal.levels===6 && principal.due>=1
    && !principal.ordinaryPractice && !principal.b10Practice)
} catch(e) {
  console.error(JSON.stringify({result:'FAIL',kind:e.name,line:e.stack?.match(/local-grammar-evidence[.]mjs:(\d+)/)?.[1]}))
  process.exitCode=1
}
