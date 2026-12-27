// Verify only the synthetic export from a completed local-operations-browser run.
// The digest is printed by that test. No user identifiers, wall-clock changes or direct DB writes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { checkDocker,containers,run } from '../../../scripts/dev/windows/local.mjs'

const [mode,digest] = process.argv.slice(2)
assert.equal(mode,'--expired')
assert.match(digest,/^[0-9a-f]{16}$/)
checkDocker()
const mysql = containers(['mysql']).mysql
assert.ok(mysql?.healthy)
const runner = localClient()
const path = '/admin/recovery/local-lab'
const hash = trace => createHash('sha256').update(trace).digest('hex').slice(0,16)
const count = (schema,query) => Number(run('docker',['exec','-i',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 ' + schema],{input:query}))
let stage = 'login'
try {
  await runner.start('ops-runner')
  stage='expired-record'
  const matches = (await runner.call('GET',path)).tasks.filter(task => task.kind==='EXPORT' && hash(task.traceId)===digest)
  assert.ok(matches.length>=1 && matches.every(task=>task.status==='EXPIRED' && Date.parse(task.expiresAt)<Date.now()))
  let verified = 0
  for(const task of matches) {
    const id = task.jobId
    assert.match(id,/^[a-f0-9-]{36}$/)
    stage = 'approved-only'
    const approved = count('workflow_service',"SELECT COUNT(*) FROM workflow_local_ops_task WHERE job_id='"+id+
      "' AND action_kind='EXPORT' AND status='EXECUTED' AND expires_at<=CURRENT_TIMESTAMP(6);")
    if (!approved) continue
    stage = 'download-denied'
    await runner.call('POST',path,{action:'DOWNLOAD',jobId:id},[410])
    stage = 'expired-bytes-erased'
    assert.equal(count('audit_service',"SELECT COUNT(*) FROM audit_local_ops_summary WHERE job_id='"+id+
      "' AND report_json IS NULL AND cleared_at>=expires_at;"),1)
    verified++
  }
  assert.equal(verified,1)
  console.log(JSON.stringify({result:'PASS',scope:'natural-expiry',traceDigest:digest,rejected:410,purged:verified}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',stage,status:runner.calls.at(-1)?.status,error:error.name}))
  process.exitCode=1
} finally { await runner.finish() }
