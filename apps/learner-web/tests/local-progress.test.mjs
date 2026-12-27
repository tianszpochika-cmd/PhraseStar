import test from 'node:test'
import assert from 'node:assert/strict'
import '../../../scripts/dev/register-typescript.mjs'
const {progressSnapshot,bindProgress}=await import('../../../packages/domain/src/local-practice/progress.ts')
const {skillsRoute}=await import('../../../packages/domain/src/local-practice/account.ts')
const initial=()=>({data:{
  history:[],revision:6,unlocked:true,
  progress:{serverNow:1000,exams:1,expired:1,dictations:1,dictationMatches:1,writings:1,repairs:0,repairMatches:0,
    skills:[{paper:'CET4',skill:'grammar',correct:3,total:4,unanswered:0,unclassified:0}],
    mistakes:[{paper:'CET4',skill:'grammar',question:3,wrongCount:1,state:'PENDING_RETRY',due:true,nextAt:900,
      variantRef:'1'.repeat(64),exercise:{skill:'grammar',stem:'A new sentence',options:['one','two','three']}}]}
}})
const after=()=>{
  const snapshot=initial()
  snapshot.data.revision++
  const report=snapshot.data.progress
  const row=report.mistakes[0]
  delete row.exercise
  delete row.variantRef
  row.due=false
  row.nextAt=report.serverNow+86400000
  row.state='DELAY_VERIFY_D1'
  report.repairs=report.repairMatches=1
  return snapshot
}
const state=()=>({revision:0,busy:false,pending:false})

test('L14-04 isolates papers and rejects leaked keys, incoherent counts or early review variants',()=>{
  assert.equal(progressSnapshot(initial()).report.mistakes.length,1)
  assert.equal(progressSnapshot(after()).report.repairMatches,1)
  for(const mutate of [
    value=>value.history=[{reference:'secret'}],
    value=>value.progress.repairs=-1,
    value=>value.progress.skills[0].correct=5,
    value=>value.progress.mistakes[0].state='MASTERED',
    value=>value.progress.mistakes[0].nextAt=1001,
    value=>value.progress.mistakes[0].exercise.reference='two',
    value=>value.progress.mistakes[0].exercise.skill='reading',
    value=>value.progress.mistakes[0].paper='CET6',
    value=>value.progress.mistakes[0].variantRef='bad',
  ]) {
    const snapshot=initial()
    mutate(snapshot.data)
    assert.throws(()=>progressSnapshot(snapshot))
  }
})

test('L14-04 report-only UI cannot post even when a follow-up is due',async()=>{
  const model=state(), calls=[]
  const ui=bindProgress(model,skillsRoute,async (...args)=>{calls.push(args);return initial()},()=>assert.fail(),true)
  await ui.refresh()
  await ui.answer(model.report.mistakes[0],1)
  assert.deepEqual(calls,[['/assessment/local-skills?include=progress']])
  ui.dispose()
  assert.equal(model.report,undefined)
})

test('L14-04 recovery reuses its private command key and reads a fresh owner result before feedback',async()=>{
  const model=state(), writes=[]
  let saved=0
  const ui=bindProgress(model,skillsRoute,async (path,body,key)=>{
    if(!body) return writes.length?after():initial()
    writes.push({path,body,key})
    if(writes.length===1) throw {status:503}
    return {data:{revision:7}}
  },()=>saved++,false)
  await ui.refresh()
  const row=model.report.mistakes[0]
  await ui.answer(row,-1)
  assert.equal(writes.length,0)
  await ui.answer(row,1)
  assert.equal(model.error,'unavailable')
  assert.equal(saved,0)
  assert.equal(model.pending,true)
  await ui.refresh()
  assert.deepEqual(writes[1],writes[0])
  assert.deepEqual(writes[0].body,{action:'REPAIR',expectedRevision:6,paper:'CET4',question:3,variantRef:'1'.repeat(64),option:1})
  assert.equal(model.feedback,'done')
  assert.equal(saved,1)
  assert.equal(model.report.mistakes[0].state,'DELAY_VERIFY_D1')
  await ui.answer(row,0)
  assert.equal(writes.length,2)
})
test('L14-04 a stale submission clears previous answers and a late network reply cannot re-open the report',async()=>{
  const model=state()
  let resolve
  let initialRead=true
  const ui=bindProgress(model,skillsRoute,async (_path,body)=>{
    if(body) throw {status:409}
    if(initialRead){initialRead=false;return initial()}
    return new Promise(done=>resolve=done)
  },()=>assert.fail(),false)
  await ui.refresh()
  await ui.answer(model.report.mistakes[0],1)
  assert.equal(model.error,'stale')
  assert.equal(model.report,undefined)
  assert.equal(model.pending,false)
  const pending=ui.refresh()
  ui.dispose()
  resolve(after())
  await pending
  assert.equal(model.report,undefined)
})
