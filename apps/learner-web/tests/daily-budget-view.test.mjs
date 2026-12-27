import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../../../packages/domain/src/local-practice/daily-budget.ts',import.meta.url),'utf8')
const api={}
new Function('exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(api)
const queue={targetMinutes:15,arrangements:[{itemId:'4001'}]}
const row={itemId:'4001',estimatedMinutes:2,budgetLane:'GOAL_NEW',estimateVersion:'test',primaryReasonCode:'GOAL_FOUNDATION',candidateId:'candidate_00004001',arrangement:'DUE'}
const day={policyVersion:'P1_DAILY_PLAN_V1',mode:'NORMAL',quotaMinutes:15,totalCap:17,plannedMinutes:13,
  usedMinutes:6,remainingMinutes:11,reviewCap:6,goalCap:6,rotationCap:3,debtMinutes:2,catchUpDays:0,
  backlogRemainingAfterWindow:0,goalLightItemUnavailable:false}
const parse = (dailyBudget,items=[row])=>api.withDailyBudget(queue,{data:{dailyBudget,items}})
const tr = (key,params) => key+(params ? JSON.stringify(params):'')

test('Legacy and malformed payloads leave authenticated task order and counts unchanged',()=>{
  assert.equal(parse(undefined),queue)
  for (const changes of [{mode:'FAST'},{reviewCap:-1},{totalCap:16},{usedMinutes:15.1},{remainingMinutes:12},
      {quotaMinutes:5},{plannedMinutes:22},{mode:'CATCH_UP',catchUpDays:10},{policyVersion:'unknown'}]) {
    assert.equal(parse({...day,...changes}),queue)
  }
  for(const bad of [{estimatedMinutes:0},{estimatedMinutes:46},{estimatedMinutes:1.2},{budgetLane:'OPTIONAL'},
      {primaryReasonCode:'bad'},{candidateId:''},{estimateVersion:null},{arrangement:'DEFERRED'}]){
    assert.deepEqual(parse(day,[{...row,...bad}]).estimates,{})
  }
  assert.deepEqual(parse(day,[row,row]).estimates,{})
  assert.deepEqual(api.budgetSummary(undefined,tr),[])
})

test('Displayed estimates exclude unassigned capacity and never report study activity',()=>{
  const parsed=parse(day)
  assert.equal(parsed.arrangements,queue.arrangements)
  assert.deepEqual(api.budgetSummary(parsed.dailyBudget,tr),['budgetSummary{"total":13,"remaining":7}'])
  assert.equal(api.estimateLabel(parsed.estimates['4001'],tr),'estimateMinutes{"minutes":2} · reasonFoundation')
  assert.equal(api.estimateLabel({...row,primaryReasonCode:'FUTURE_CODE'},tr),'estimateMinutes{"minutes":2}')
  assert.equal(api.estimateLabel({...row,primaryReasonCode:'D7_VERIFICATION'},tr),'estimateMinutes{"minutes":2}')
  assert.deepEqual(api.budgetSummary({...day,mode:'CATCH_UP',catchUpDays:7,reviewCap:11,goalLightItemUnavailable:true,
    backlogRemainingAfterWindow:4},tr),['budgetSummary{"total":13,"remaining":7}',
    'budgetCatchUp{"days":7,"cap":11}','budgetCarry{"count":4}','budgetUnavailable'])
})

test('Only the frozen C4 reason codes have a localized explanation',()=>{
  const policy=JSON.parse(readFileSync(new URL('../../../config/p1r-learning-loop-contract.v1.json',import.meta.url),'utf8'))
  const codes=Object.values(policy).find(section=>section?.algorithmVersion==='P1_DAILY_PLAN_V1').reasonCodes
  assert.deepEqual(Object.keys(api.reasonLabels).sort(),[...codes].sort())
})

test('Both supported locales provide human-readable minute estimates and explanations',()=>{
  const copy = {}
  const messages = readFileSync(new URL('../../../packages/i18n/src/mobile-resources/verified-practice.ts',import.meta.url),'utf8')
  new Function('exports',ts.transpileModule(messages,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(copy)
  for (const english of [true,false]) {
    const words = copy.verifiedPracticeCopy(english)
    for (const key of [...Object.values(api.reasonLabels),'budgetCompleted','budgetSummary','budgetCatchUp','budgetCarry','estimateMinutes']) {
      assert.ok(words[key]?.trim(),key)
    }
    const show = (key,params={}) => words[key].replace(/[{](\w+)[}]/g,(_,name)=>String(params[name]))
    assert.match(api.budgetSummary(day,show)[0],/13.+7/)
    assert.match(api.estimateLabel(row,show),/2/)
  }
})
