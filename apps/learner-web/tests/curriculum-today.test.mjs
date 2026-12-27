import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function moduleAt(path) {
  const js = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const binding = {}
  new Function('exports', js.outputText)(binding)
  return binding
}

const { verifiedPracticeCopy } = moduleAt('../../../packages/i18n/src/mobile-resources/verified-practice.ts')
for (const app of ['learner-web', 'mobile']) {
  const { parsePlanTodayQueue } = moduleAt('../../' + app + '/src/domain/plan-today.ts')
  test(app + ' renders only active, server-assigned D1 or D7 checks', () => {
    const task = {itemId:'61000101', arrangement:'DUE', practiceKind:'repair',
      taskType:'DELAY_VERIFICATION_DUE', practiceTargetId:'9951'}
    const repairProgress = {workflowState:'DELAY_VERIFY_D1',verificationStage:'D1',isDue:true,repairAvailability:'ACTIVE'}
    const parse = item => parsePlanTodayQueue({data:{items:[item]}}).arrangements[0]
    assert.equal(parse({...task,repairProgress}).practiceTaskId, '9951')
    assert.equal(parse({...task,repairProgress:{...repairProgress,workflowState:'DELAY_VERIFY_D7',verificationStage:'D7'}}).repairStage, 'D7')
    for (const delta of [{isDue:false}, {repairAvailability:'WAITING_FOR_CONTENT'}, {verificationStage:'D7'}, {isDue:1}]) {
      assert.equal(parse({...task,repairProgress:{...repairProgress,...delta}}).practiceTaskId, undefined)
    }
    assert.equal(parse({...task,repairProgress,arrangement:'DEFERRED'}).practiceTaskId,undefined)
    assert.equal(parse({...task,repairProgress,practiceTargetId:'../other'}).practiceTaskId,undefined)
  })
  test(app + ' labels only server-assigned NEW items as new practice', () => {
    const item = { itemId:'61000101', stage:'NEW', arrangement:'DUE', practiceTaskId:'ltask_due_61000101' }
    const inputs = ['VOCABULARY_REVIEW', 'GRAMMAR_PRACTICE', 'READING', undefined]
    const mapped = inputs.map(taskType => parsePlanTodayQueue({ data: { items: [{ ...item, taskType }] }}).arrangements[0].newStudy)
    assert.deepEqual(mapped, ['newWord', 'newGrammar', 'newReading', 'newPractice'])
    for (const en of [true, false]) {
      const strings = verifiedPracticeCopy(en)
      assert.equal(new Set(mapped.map(key => strings[key])).size, 4)
      assert.ok(mapped.every(key => strings[key] && strings[key] !== strings.dueReview))
    }
    for (const change of [{stage:'LEARNING'}, {stage:'REVIEW'}, {stage:null}, {arrangement:'DEFERRED'}, {arrangement:null}]) {
      assert.equal(parsePlanTodayQueue({data:{items:[{...item,...change}]}}).arrangements[0].newStudy, undefined)
    }
  })
}
