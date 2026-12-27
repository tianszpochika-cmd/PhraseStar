import test from 'node:test'
import assert from 'node:assert/strict'
import '../../../scripts/dev/register-typescript.mjs'
const {bindCoursePoints}=await import('../../../packages/domain/src/local-game/completion-score.ts')
const sample={subjectRef:'owner',featureEnabled:true,serverScore:30,streakDays:1}
test('L22 verified course points read the owner score without adding game XP',async()=>{
  const view={busy:false}
  const reader=bindCoursePoints(view,()=>sample.subjectRef,async()=>({data:sample}))
  await reader.refresh()
  assert.equal(view.xp,30)
  assert.equal(view.streak,1)
  assert.equal(view.busy,false)
  reader.dispose()
  assert.equal(view.xp,undefined)
})
test('L22 no mismatched subject, disabled feature, invalid score, permission denial or late read becomes a score',async()=>{
  for(const value of [{...sample,subjectRef:'other'},{...sample,featureEnabled:false},{...sample,serverScore:-1}]){
    const view={busy:false}
    await bindCoursePoints(view,()=>sample.subjectRef,async()=>value).refresh()
    assert.equal(view.error,'failure')
    assert.equal(view.xp,undefined)
  }
  for(const [status,error] of [[401,'session'],[403,'denied'],[429,'rate']]){
    const view={busy:false}
    await bindCoursePoints(view,()=>sample.subjectRef,async()=>{throw {status}}).refresh()
    assert.equal(view.error,error)
    assert.equal(view.xp,undefined)
  }
  const view={busy:false}
  let subject=sample.subjectRef
  const request=bindCoursePoints(view,()=>subject,async()=>sample).refresh()
  subject='other'
  await request
  assert.equal(view.xp,undefined)
})
