// L40. Exercise only the four local A2 comparison accounts after all plans are generated.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {root} from './windows/local.mjs'
import {localClient} from './local-learner.mjs'
import {gatewayOrigin} from './local-iam.mjs'
import {distribution} from './local-readiness-load.mjs'

const [id,...rest]=process.argv.slice(2)
assert(!rest.length&&/^[a-f0-9]{12}$/.test(id))
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
const clients=[],facts=new Map(),subjects=new Set(),samples=[]
const goals=['FOUNDATION','COLLEGE_CET','POSTGRADUATE_ENGLISH','WORKPLACE_DAILY']
const queries=['/learning/today','/learning/stats/daily-report']
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
async function read(index,path,lane){
  const start=performance.now()
  let outcome='failed'
  try{
    const value=await clients[index].call('GET',path)
    const key=index+path
    if(path===queries[0])assert(value.items.length>0&&value.completedTodayCount===0)
    else assert(value.period&&value.period.availability)
    const digest=hash(path===queries[0]?value.items.map(t=>[t.itemId,t.arrangement,t.practiceTaskId,t.estimatedMinutes]):
      [value.period.periodStart,value.period.newItems,value.period.reviewItems,value.period.accuracy])
    if(facts.has(key))assert.equal(facts.get(key),digest)
    else facts.set(key,digest)
    outcome='ok'
  } finally{samples.push({lane,path,ms:performance.now()-start,outcome})}
}
let failed=false
try{
  for(const [n,goal] of goals.entries()){
    const alias='goal-'+id+'-'+n
    for(const suffix of ['.registered','.json'])assert(existsSync(join(root,'.runtime','local-accounts',alias+suffix)))
    const client=localClient()
    clients.push(client)
    await client.start(alias)
    const me=await client.call('GET','/iam/principal/me')
    const target=await client.call('GET','/learner/targets')
    assert(target.goalCode===goal&&target.targetLevel==='A2'&&target.dailyQuotaMinutes===15)
    assert(me.status==='ACTIVE'&&me.principalId)
    subjects.add(hash(me.principalId))
  }
  assert.equal(subjects.size,4)
  for(const i of clients.keys())for(const path of queries)await read(i,path,'sequential')
  for(let round=0;round<6;round++){
    const outcomes=await Promise.allSettled(clients.flatMap((_,i)=>queries.map(path=>read(i,path,'concurrent'))))
    assert(outcomes.every(r=>r.status==='fulfilled'))
    await wait(600)
  }
  assert.equal(samples.length,56)
  assert.equal(facts.size,8)
} catch(error){
  failed=true
  console.error(JSON.stringify({name:error.name,statuses:clients.map(c=>c.calls.at(-1)?.status),
    line:error.stack?.split('\n').find(s=>s.includes('local-study-read-load.mjs:'))}))
} finally{
  const done=await Promise.allSettled(clients.map(c=>c.finish()))
  if(done.some(r=>r.status==='rejected'))failed=true
  console.log(JSON.stringify({result:failed?'FAIL':'PASS',accounts:subjects.size,requests:samples.length,
    retries:0,peak:8,stages:['sequential','concurrent'].map(lane=>({lane,
    today:distribution(samples.filter(r=>r.path===queries[0]&&r.lane===lane)),
    daily:distribution(samples.filter(r=>r.path===queries[1]&&r.lane===lane))}))}))
  if(failed)process.exitCode=1
}
