// L23. Only synthetic, independently checked inputs may create new records.
// Changing a source, a blind sheet, or owner input invalidates the local preflight.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,lstatSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {isDeepStrictEqual} from 'node:util'
import {localClient} from '../dev/local-learner.mjs'
import {root,secureLocalDirectory} from '../dev/windows/local.mjs'
import {inspectEditorialPack} from './check-local-drafts.mjs'
import {reviewedDictionary,reviewedSupplement} from './check-usage-reviews.mjs'
import {drafts,grade,workbooks} from './practice-workbooks.mjs'
import {advancedDrafts} from './advanced-curriculum.mjs'
import {pilotDrafts,pilotSource} from './lexical-pilot.mjs'
import {reviewAnswers} from './lexical-review.mjs'

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const dir=join(root,'.runtime','editorial-preflight')
const intro='/admin/content-commands'
const batch=intro+'/import/batch'
const license='PENDING-REVIEW'
function readProof(file) {
  const info=lstatSync(file)
  assert(info.isFile()&&info.nlink===1&&info.size<32768)
  return JSON.parse(readFileSync(file,'utf8'))
}
export function reviewedUnit(file,pack=workbooks()) {
  assert(/^[abc][12]-[0-9]{2}$/.test(file))
  const selected=pack.units.filter(u=>u.file===file)
  assert(selected.length>0 && !pack.provenance.allowsLearning)
  const evidence=grade(pack,file,readProof(join(root,'.runtime','editorial-workbooks',file+'.answers.json')))
  assert.deepEqual(evidence.wrong,[])
  const code='VOCAB-EN-LAB-WORKBOOK-'+file.toUpperCase()
  const sourceCode='LOCAL-EN-WORKBOOK-V1'
  const {batches,readings}=drafts({...pack,units:selected})
  for (const group of batches) for(const entry of group.items) {
    entry.contentCode=code
    entry.item.sourceCode=sourceCode
  }
  for (const draft of readings) draft.content.sourceCode=sourceCode
  return {contentCode:code,status:'DRAFT_ONLY',allowsLearning:false,sourceCode,licenseCode:license,batches,readings,
    sourceDigest:evidence.revision,inputDigest:hash({batches,readings}),reviewDigest:hash(evidence)}
}

/** Only independently checked, unchanged, private workbook sources may be
 * copied for local synthetic trials. No mutations or rights changes here. */
export function checkedWorkbooks(files) {
  assert(files.length>=1 && files.length<=10 && new Set(files).size===files.length)
  const pack=workbooks()
  for (const name of files) {
    const {batches,readings,contentCode,...fields}=reviewedUnit(name,pack)
    const {sourceCode,licenseCode,sourceDigest,inputDigest,reviewDigest}=fields
    const proof={kind:'workbook',name,contentCode,sourceCode,licenseCode,sourceDigest,inputDigest,reviewDigest}
    assert.deepEqual(readProof(join(dir,hash(proof)+'.json')),proof,'No matching preflight for '+name)
    const snapshot=inspectEditorialPack(contentCode,{batches,readings})
    assert.equal(snapshot.result,'PASS','Unverified editorial rows for '+name)
  }
  return {...pack,units:pack.units.filter(unit=>files.includes(unit.file))}
}

const courseReviews={
  advanced:['learning-l24-advanced-cloze','learning-l24-advanced-course'],
  pilot:['root-independent-1','placement-pilot-2'],
  'frequent-02':['root-independent-2','placement-course-2'],
  'upper-03':['root-independent-3','placement-upper-2'],
}

export function reviewedCourse(name) {
  assert(Object.hasOwn(courseReviews,name))
  const files=[...courseReviews[name],'root-l24-'+name+'-transcript']
  const grades=['cloze','course','transcript'].map((scope,i)=>{
    const row=readProof(join(root,'.runtime','phase2-lexicon',files[i]+'.json'))
    const result=reviewAnswers(row.revision,row.answers,name,scope)
    assert(result.total>0 && result.matched===result.total && !result.allowsLearning)
    return result
  })
  const {curriculum,drafts:{batches,readings}}=name==='advanced'?advancedDrafts():pilotDrafts(pilotSource(name))
  const sourceDigest=hash(curriculum)
  assert.equal(curriculum.provenance.allowsLearning,false)
  assert.equal(curriculum.provenance.licenseCode,license)
  assert.equal(grades.reduce((sum,g)=>sum+g.total,0),curriculum.lessons.reduce((n,u)=>
    n+u.words.reduce((t,w)=>t+w.questions.length,0)+u.grammar.questions.length+u.article.reading.length,0)
    +curriculum.placement.reduce((n,p)=>n+p.questions.length,0))
  const contentCode='VOCAB-EN-LAB-COURSE-'+name.toUpperCase()
  const sourceCode='LOCAL-EN-COURSE-V1'
  for (const group of batches) for (const row of group.items) {
    row.contentCode=contentCode
    const input=row.lexeme??row.item
    assert.equal(input.sourceCode,'LOCAL-EN-EDITORIAL-V1')
    input.sourceCode=sourceCode
  }
  for (const row of readings) {
    assert(/^local[.]en[.][a-z][a-z-]{1,40}$/.test(row.contentCode))
    row.content.sourceCode=sourceCode
  }
  return {contentCode,sourceCode,batches,readings,sourceDigest,status:'DRAFT_ONLY',allowsLearning:false,
    licenseCode:license,inputDigest:hash({batches,readings}),reviewDigest:hash(grades)}
}

export function plan(kind,name) {
  assert(['dictionary','workbook','usage','course'].includes(kind) && /^[a-z0-9-]{2,32}$/.test(name))
  const wordPack=kind==='dictionary'||kind==='usage'
  const loadWords=kind==='usage'?reviewedSupplement:reviewedDictionary
  const bundle=wordPack?{...loadWords(name),readings:[]}:kind==='course'?reviewedCourse(name):reviewedUnit(name)
  const {status,allowsLearning,sourceCode,licenseCode,contentCode,batches,readings,sourceDigest,inputDigest,reviewDigest}=bundle
  assert(status==='DRAFT_ONLY' && allowsLearning===false && licenseCode===license)
  assert.equal(sourceCode,'LOCAL-EN-'+kind.toUpperCase()+'-V1')
  assert.equal(contentCode,'VOCAB-EN-LAB-'+(kind==='dictionary'?'':kind.toUpperCase()+'-')+name.toUpperCase())
  for(const group of batches) {
    assert(group.dryRun===true && group.items.length && group.items.length<=100)
    for(const entry of group.items) {
      const field=wordPack||kind==='course'&&entry.lexeme?'lexeme':'item'
      assert.deepEqual(Object.keys(entry).sort(),['contentCode',field])
      assert(entry.contentCode===contentCode && entry[field].sourceCode===sourceCode && entry[field].licenseCode===license)
    }
  }
  for(const row of readings) assert(row.command==='CREATE_DRAFT' && row.expectedStateVersion===0 &&
    row.content.sourceCode===sourceCode && row.content.licenseCode===license)
  assert.equal(inputDigest,wordPack?hash(batches):hash({batches,readings}))
  const proof={kind,name,contentCode,sourceCode,licenseCode,sourceDigest,inputDigest,reviewDigest}
  const signature=hash(proof)
  return {batches,readings,proof,signature}
}

async function execute(args) {
  const [mode,kind,name,confirm]=args
  assert(['--preflight','--drafts','--verify'].includes(mode))
  assert.equal(args.length,mode==='--drafts'?4:3)
  const {batches,readings,proof,signature}=plan(kind,name)
  const code=proof.contentCode
  const scan=()=>inspectEditorialPack(code,{batches,readings})
  const before=scan()
  if(mode==='--verify') {
    assert.equal(before.result,'PASS')
    return {result:'PASS',pack:code,readBack:before.checked,counts:before.expected,allowsLearning:false}
  }
  mkdirSync(dir,{recursive:true,mode:0o700})
  secureLocalDirectory(dir)
  const file=join(dir,signature+'.json')
  if(mode==='--drafts') assert(signature===confirm&&isDeepStrictEqual(readProof(file),proof),'Stale preflight')
  let validated=0,created=0,articles=0,posted=0
  const editor=localClient()
  const post=async(path,body)=>{
    if(posted && posted%12===0)await wait(62000)
    posted++
    return editor.call('POST',path,body,[200,201,202],'draft23-'+hash({path,body}))
  }
  try {
    await editor.start('editor')
    const me=await editor.call('GET','/iam/principal/me')
    assert.equal(me.status,'ACTIVE')
    assert(me.permissions.includes('admin.content.write'))
    const pending=remainingBatches(batches,before.existing)
    for(const items of pending) {
      const receipt=await post(batch,{items,dryRun:true})
      assert(receipt.dryRun===true&&receipt.total===items.length&&receipt.accepted===0&&receipt.invalid===0&&
        receipt.items.length===items.length&&receipt.items.every(row=>row.status==='READY' && row.action==='CREATE'))
      validated+=items.length
    }
    if(mode==='--preflight'){
      if(!existsSync(file))writeFileSync(file,JSON.stringify(proof),{flag:'wx',mode:0o600})
      assert.deepEqual(readProof(file),proof)
      return {result:'PASS',...proof,signature,validated,unsubmittedReadingDrafts:readings.length,existing:before.checked}
    }
    assert.equal(plan(kind,name).signature,signature)
    const now=scan()
    assert.deepEqual(before,now,'Candidate pack changed during preflight')
    for(const items of pending) {
      const result=await post(batch,{items})
      assert.equal(result.accepted,items.length)
      assert.equal(result.failed,0)
      assert.equal(result.skipped,0)
      created+=result.accepted
    }
    for(const row of readings) {
      if(before.existing.has('article|'+row.contentCode))continue
      const response=await post(intro,row)
      assert(response.contentVersionId||response.commandId)
      articles++
    }
    const stored=scan()
    assert.equal(stored.result,'PASS')
    assert.equal(stored.checked,before.checked+created+articles)
    return {result:'PASS',mode:'DRAFT_ONLY',pack:code,created,articles,readBack:stored.checked,signature,allowsLearning:false}
  } finally {await editor.finish()}
}
// A full batch of 100 lexemes can outlast the gateway client's 15-second
// budget. Preserve the reviewed source and preflight each smaller request.
export function remainingBatches(batches,existing) {
  return batches.flatMap(group=>{
    const rows=group.items.filter(entry=>!existing.has(
      entry.lexeme?'word|'+entry.lexeme.headword:'item|'+entry.item.stem))
    const chunks=[]
    for(let i=0;i<rows.length;i+=40)chunks.push(rows.slice(i,i+40))
    return chunks
  })
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {console.log(JSON.stringify(await execute(process.argv.slice(2))))}
  catch (error) {
    console.error(JSON.stringify({result:'FAIL',name:error.name,line:error.stack?.split('\n').find(l=>l.includes('reviewed-intake.mjs:')),
      reason:/^(Candidate pack changed|Existing local material|Non-draft|Stale preflight|POST |GET )/.test(error.message)?error.message.split('\n')[0]:undefined}))
    process.exitCode=1
  }
}
