import test from 'node:test'
import assert from 'node:assert/strict'
import {canRestoreTrial,targetedEdition,syntheticEdition} from './local-placement-editions.mjs'
import {inspectGoalSource} from './local-placement-goals.mjs'
import {verifyDraw} from './local-placement-goal-draw.mjs'

test('a failed exercise may only restore a confirmed temporary head',()=>{
  const view={revision:8,activeVersion:3,editions:[
    {version:1,status:'ARCHIVED',title:targetedEdition().title},{version:3,status:'PUBLISHED'}
  ]}
  const own=new Set([2,3])
  const receipt={revision:8,activeVersion:3}
  assert(canRestoreTrial(view,1,receipt,own))
  assert(!canRestoreTrial({...view,revision:9},1,receipt,own))
  assert(!canRestoreTrial(view,1,receipt,new Set([2])))
  assert(!canRestoreTrial(view,1,{...receipt,activeVersion:2},own))
  assert(!canRestoreTrial({...view,activeVersion:0},1,{revision:8,activeVersion:0},own))
  const withdrawn={revision:8,activeVersion:0,version:3,status:'WITHDRAWN'}
  assert(canRestoreTrial({...view,activeVersion:0},1,withdrawn,own))
  assert(!canRestoreTrial({...view,activeVersion:0},1,{...withdrawn,version:4},own))
})

test('goal labels preserve bodies and scores and require real alternatives',()=>{
  assert.deepEqual(inspectGoalSource(syntheticEdition(),targetedEdition()),{
    FOUNDATION:7,COLLEGE_CET:8,POSTGRADUATE_ENGLISH:5,WORKPLACE_DAILY:10,
  })
  for(const damage of [
    row=>row.items[3].correctOption='missing',
    row=>row.items[1].goalCode=row.items[0].goalCode,
    row=>row.items[7].goalCode='goal-not-supported',
    row=>row.items.reverse()
  ]){
    const edition=targetedEdition()
    damage(edition)
    assert.throws(()=>inspectGoalSource(syntheticEdition(),edition))
  }
})

test('goal witnesses enforce each available match and reject a misplaced, duplicate or revealing item',()=>{
  const {items}=targetedEdition()
  function question(index){
    const {stem,options}=items[index-1]
    return {stem,options,itemId:index}
  }
  const valid=[13,3,21,14,5,25,17,7,19,9].map(question)
  assert.equal(verifyDraw(valid,'WORKPLACE_DAILY').hits.length,9)
  assert.throws(()=>verifyDraw(valid,'FOUNDATION'))
  for(const change of [
    q=>q[0]=question(11),
    q=>q[0]=q[1],
    q=>q[9].goalCode='WORKPLACE_DAILY',
    q=>q[7].options.reverse(),
  ]){
    const copy=structuredClone(valid)
    change(copy)
    assert.throws(()=>verifyDraw(copy,'WORKPLACE_DAILY'))
  }
})
