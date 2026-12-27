// Only the B9 dry run is permitted. Article drafts have no dry-run endpoint.
import assert from 'node:assert/strict'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {localClient} from '../dev/local-learner.mjs'
import {root,secureLocalDirectory} from '../dev/windows/local.mjs'
import {workbooks,drafts,grade} from './practice-workbooks.mjs'
import {setTimeout as wait} from 'node:timers/promises'

const [mode,...files]=process.argv.slice(2)
assert.equal(mode,'--dry-run')
const full=workbooks()
const selected=full.units.filter(u=>!files.length||files.includes(u.file))
assert(selected.length && files.every(f=>selected.some(u=>u.file===f)))
const dir=join(root,'.runtime','editorial-workbooks')
mkdirSync(dir,{recursive:true,mode:0o700})
secureLocalDirectory(dir)
const evidence={files:{},reviewed:0,items:0,invalid:0,accepted:0,batches:0,articleDrafts:0,allowsLearning:false}
for(const file of new Set(selected.map(u=>u.file))){
  const result=grade(full,file,JSON.parse(readFileSync(join(dir,file+'.answers.json'),'utf8')))
  assert.deepEqual(result.wrong,[],'Resolve the review before preflight')
  evidence.reviewed+=result.questions
  evidence.files[file]=result.revision
}
const {readings,batches}=drafts({...full,units:selected})
evidence.articleDrafts=readings.length
const editor=localClient()
try{
  await editor.start('editor')
  const info=await editor.call('GET','/iam/principal/me')
  assert(info.permissions.includes('admin.content.write') && info.status==='ACTIVE')
  for(const batch of batches){
    assert(batch.dryRun && batch.items.length<=100 && batch.items.every(i=>i.item.licenseCode==='PENDING-REVIEW'))
    if(evidence.batches && evidence.batches%12===0)await wait(62000)
    const check=await editor.call('POST','/admin/content-commands/import/batch',batch,[200,201,202])
    assert(check.dryRun && check.total===batch.items.length && check.accepted===0 && check.invalid===0)
    evidence.batches++
    evidence.items+=check.total
  }
  const file='preflight-'+randomUUID()+'.json'
  writeFileSync(join(dir,file),JSON.stringify(evidence,null,2),{flag:'wx',mode:0o600})
  console.log(JSON.stringify({...evidence,files:Object.keys(evidence.files).length,file}))
} finally {await editor.finish()}
