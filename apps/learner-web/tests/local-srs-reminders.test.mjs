import test from 'node:test'
import assert from 'node:assert/strict'
import '../../../scripts/dev/register-typescript.mjs'
const {reviewReminders}=await import('../../../packages/domain/src/local-practice/review-reminders.ts')
const {activeReview:createReview}=await import('../../../packages/domain/src/local-practice/active-review.ts')
const activeReview=({transport,...context})=>createReview({...context,service:reviewReminders(transport),
  today:()=>transport.request('/learning/today','GET')})

function api(start) {
  const calls=[]
  let value=start
  const client=reviewReminders({key:name=>name+'-synthetic-1234',request:async(path,method,body,headers)=>{
    calls.push({path,method,body,headers})
    if(method==='PUT') {
      assert.equal(headers['If-Match'],String(value.version))
      assert.equal(body.expectedVersion,value.version)
      value={...value,version:value.version+1,granted:body.granted,
        ...(value.srsAvailable?{includeSrs:body.includeSrs===true}:{})}
    }
    if(method==='POST') return {data:{status:'READY',count:1,replayed:false}}
    return {data:value}
  }})
  return {client,calls}
}

test('L54 an older consent grants only follow-ups and never upgrades implicitly',async()=>{
  const {client,calls}=api({available:true,granted:false,version:0,replayed:false})
  const initial=await client.consent()
  assert.equal(await client.refresh(initial),'')
  await assert.rejects(client.choose(initial,true))
  assert.equal(calls.length,1)
  const old=await client.choose(initial)
  assert.deepEqual(calls[1].body,{expectedVersion:0,granted:true})
  assert.equal(await client.refresh(old),'reminderReady')
})

test('L54 extending and narrowing regular review scope need explicit versioned choices',async()=>{
  const {client,calls}=api({available:true,granted:true,srsAvailable:true,includeSrs:false,version:1})
  const followups=await client.consent()
  assert.equal(calls.length,1)
  const both=await client.choose(followups,true)
  assert.deepEqual(calls[1].body,{expectedVersion:1,granted:true,includeSrs:true})
  assert.equal(await client.refresh(both),'reminderUpdated')
  assert.deepEqual(calls[3].body,{expectedConsentVersion:2})
  const narrowed=await client.choose(both,true)
  assert.deepEqual(calls[4].body,{expectedVersion:2,granted:true,includeSrs:false})
  assert.equal(narrowed.includeSrs,false)
  assert.equal(narrowed.granted,true)
  const withdrawn=await client.choose(narrowed)
  assert.equal(withdrawn.granted,false)
  assert.equal(await client.refresh(withdrawn),'')
})

test('L54 contradictory scopes do not trigger any delivery',async()=>{
  for(const value of [{granted:false},{available:false},{srsAvailable:false},{includeSrs:'yes'},{srsAvailable:1}]) {
    const {client,calls}=api({available:true,granted:true,srsAvailable:true,includeSrs:true,version:1,...value})
    await assert.rejects(client.consent())
    assert.equal(calls.length,1)
  }
})

test('L54 the active page can detect a later arrival, coalesces identical polls and honors read and revoked states',async()=>{
  let present=true,due=false,read=false,enabled=true
  const calls=[],events=[]
  const control=activeReview({active:()=>present,announce:v=>events.push(v),transport:{
    key:()=> 'test-command',
    async request(path,method) {
      calls.push([path,method])
      if(path.endsWith('/consent'))return {data:{available:true,srsAvailable:true,includeSrs:enabled,version:1,granted:true}}
      if(path.endsWith('/today'))return {data:{items:[{taskType:'VOCABULARY_REVIEW',practiceTaskId:'t',
        arrangement:'DUE',budgetLane:due?'REVIEW_REPAIR':'GOAL_NEW',dueAt:'2026-12-28T00:00:00Z',stage:due?'LEARNING':'NEW'}]}}
      return {data:{status:'READY',count:1,replayed:false}}
    }},
    inbox:async()=>[{messageId:'lr-srs-11111111-0000-0000-0000-000000000002',read}],
  })
  const writes=()=>calls.filter(([,m])=>m==='POST').length
  await control.poll()
  assert.equal(writes(),0)
  due=true
  present=false
  await control.poll()
  assert.equal(writes(),0)
  present=true
  await Promise.all([control.poll(),control.poll()])
  assert.equal(writes(),1)
  assert.equal(events.at(-1),'reminderVocabulary')
  read=true
  await control.poll()
  assert.equal(events.at(-1),'')
  enabled=false
  await control.poll()
  const called=calls.length
  await control.poll()
  assert.equal(calls.length,called)
  assert.equal(writes(),1)
})

test('L54 stale account and denied active poll never trigger the refresh command',async()=>{
  for(const status of [401,403,0]) {
    const calls=[],events=[]
    let complete
    const control=activeReview({active:()=>true,announce:value=>events.push(value),inbox:async()=>[],
      transport:{key:()=> 'unused',request(path,method) {
        calls.push(method)
        if(status)throw {status}
        return new Promise(resolve=>{complete=resolve})
      }}})
    const pending=control.poll()
    if(!status) {
      control.clear()
      complete({data:{available:true,srsAvailable:true,includeSrs:true,granted:true,version:1}})
    }
    await pending
    assert.deepEqual(calls,['GET'])
    assert.equal(events.at(-1),status?'reminderDenied':'')
  }
})
