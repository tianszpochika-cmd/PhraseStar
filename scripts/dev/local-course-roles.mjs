// L33. Only the four existing laboratory actor names and their one expected
// permission are supported. No principal or credential is stored in the journal.
import assert from 'node:assert/strict'
import {existsSync,readFileSync,writeFileSync,renameSync,lstatSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {local,root,safeDirectory} from './windows/local.mjs'

export const courseActors=[
  ['lab-course-author','content:write'],['lab-course-first','content:review:first'],
  ['lab-course-final','content:review:final'],['lab-course-publisher','content:publish']
]
const digest=s=>createHash('sha256').update(s).digest('hex')
function paths(alias){
  assert(courseActors.some(([name])=>name===alias))
  safeDirectory(join(root,'.runtime'))
  safeDirectory(local)
  return {marker:join(root,'.runtime','local-accounts',alias+'.registered'),
    journal:join(local,alias+'.pending.json')}
}
function fixture(alias) {
  const path=paths(alias).marker
  const info=lstatSync(path)
  assert(info.isFile()&&info.nlink===1&&info.size<180)
  const email=readFileSync(path,'utf8')
  assert(new RegExp('^lab-'+alias+'-[0-9a-f]{10}@local[.]invalid$').test(email))
  return email
}
export function verifyActors(sql,{recover=false,requireAll=false}={}){
  let verified=0,recovered=0
  for(const [alias,permission] of courseActors){
    const {marker,journal}=paths(alias)
    if(existsSync(journal)){
      assert(recover,'Pending course role cleanup. Use --recover-actors.')
      const stat=lstatSync(journal)
      assert(stat.isFile()&&stat.nlink===1&&stat.size<1024)
      const proof=JSON.parse(readFileSync(journal,'utf8'))
      restore(sql,alias,permission,proof)
      recovered++
    }
    if(!existsSync(marker)&&!requireAll)continue
    const email=fixture(alias)
    assert.equal(sql('iam_service',"SELECT COUNT(*) FROM iam_account WHERE identifier='"+email+
      "' AND roles='learner' AND permissions NOT LIKE '%content:%' AND permissions NOT LIKE '%admin.%';"),'1',
      'A dedicated role is still active or outside the expected scope')
    verified++
  }
  return {verified,recovered}
}
export function scopedRestore(alias,permission,proof,email){
  assert(courseActors.some(([n,p])=>n===alias&&p===permission))
  assert(new RegExp('^lab-'+alias+'-[0-9a-f]{10}@local[.]invalid$').test(email))
  assert(proof.version===1&&proof.alias===alias&&proof.permission===permission&&
    /^[a-f0-9]{64}$/.test(proof.owner)&&/^[a-f0-9]{64}$/.test(proof.original)&&
    proof.marker===digest(email),'Mismatched course journal')
  const prefix=permission+','
  const where="identifier='"+email+"' AND SHA2(principal_id,256)='"+proof.owner+"' AND roles='learner'"
  const tail='SUBSTRING(permissions,'+(prefix.length+1)+')'
  return "UPDATE iam_account SET permissions="+tail+" WHERE "+where+" AND BINARY LEFT(permissions,"+
    prefix.length+")='"+prefix+"' AND SHA2("+tail+",256)='"+proof.original+"';"+
    "SELECT COUNT(*) FROM iam_account WHERE "+where+" AND SHA2(permissions,256)='"+proof.original+"';"
}
function restore(sql,alias,permission,proof){
  assert.equal(sql('iam_service',scopedRestore(alias,permission,proof,fixture(alias))),'1',
    'Unexpected actor state. Do not remove unrelated grants.')
  const {journal}=paths(alias)
  const archive=join(local,alias+'.restored-'+randomUUID()+'.json')
  assert(dirname(resolve(journal))===resolve(local)&&dirname(resolve(archive))===resolve(local))
  assert(!existsSync(archive)&&lstatSync(journal).isFile())
  renameSync(journal,archive)
}
export function grantCourseRole(sql,cleanups,alias,permission,principalId){
  assert(courseActors.some(([n,p])=>n===alias&&p===permission))
  assert(/^[a-f0-9-]{36}$/.test(principalId))
  const marker=fixture(alias)
  const where="principal_id='"+principalId+"' AND identifier='"+marker+"' AND roles='learner'"
  const original=sql('iam_service','SELECT SHA2(permissions,256) FROM iam_account WHERE '+where+
    " AND permissions NOT LIKE '%content:%' AND permissions NOT LIKE '%admin.%';")
  assert(/^[a-f0-9]{64}$/.test(original),'Dedicated actor already privileged')
  const proof={version:1,alias,permission,original,marker:digest(marker),owner:digest(principalId)}
  writeFileSync(paths(alias).journal,JSON.stringify(proof),{mode:0o600,flag:'wx'})
  cleanups.push(()=>restore(sql,alias,permission,proof))
  assert.equal(sql('iam_service',"UPDATE iam_account SET permissions=CONCAT('"+permission+
    ",',permissions) WHERE "+where+" AND SHA2(permissions,256)='"+original+"';SELECT ROW_COUNT();"),'1')
}
