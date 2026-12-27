import test from 'node:test'
import assert from 'node:assert/strict'
import '../../../scripts/dev/register-typescript.mjs'
import {webcrypto} from 'node:crypto'
if (!globalThis.crypto) globalThis.crypto = webcrypto
const {activityRecovery} = await import('../../../packages/domain/src/local-practice/activity-recovery.ts')
const ref='fact_'+'7'.repeat(32)
const stream='e'.repeat(32)
function create() {
  const map = new Map()
  const store = {
    get length() {return map.size}, key(i){return [...map.keys()][i]},
    setItem(k,v){map.set(k,v)}, removeItem(k){map.delete(k)},getItem(k){return map.get(k)}
  }
  let now=1700000000000
  const open=(reference=ref,channel='b'.repeat(32))=>activityRecovery(reference,channel,store,()=>now)
  const journal=open(ref,stream)
  const lost=['HEARTBEAT','OFFLINE'].map((kind,i)=>({practiceRef:ref,stream,sequence:2+i,kind}))
  const record=async()=>{
    journal.save(lost)
    for(let i=0;i<50 && map.size===0;i++) await new Promise(r=>setTimeout(r,5))
    assert.equal(map.size,1)
  }
  return {open,map,record,advance(){now+=86400001},lost}
}
const send=async(signal)=>({policy:'P1_SESSION_V1',sequence:signal.sequence,creditedSeconds:0})

test('BC-065 reopened authentic round reuses each original stream and idempotency key without identifiers in storage',async()=>{
  const f=create()
  await f.record()
  const [row]=f.map.values()
  assert.ok(!row.includes(ref))
  assert.deepEqual(Object.keys(JSON.parse(row)).sort(),['expires','first','kinds','scope'])
  const requests=[]
  const post=(s,k,recover)=>{requests.push({s,k,recover});return send(s)}
  await f.open('fact_'+'6'.repeat(32)).reconcile(post,()=>true)
  await f.open().reconcile(post,()=>false)
  assert.equal(requests.length,0)
  await f.open().reconcile(post,()=>true)
  assert.deepEqual(requests,f.lost.map(s=>({s,k:'study-'+s.stream+'-'+s.sequence,recover:true})))
  assert.equal(f.map.size,0)
})

test('BC-065 interrupted recovery retains steps after a lost response, disconnect, or account change',async()=>{
  const f=create()
  await f.record()
  await assert.rejects(f.open().reconcile(async()=>{throw new Error('offline')},()=>true))
  let current=true,count=0
  await f.open().reconcile(s=>{current=false;count++;return send(s)},()=>current)
  assert.equal(count,1)
  assert.equal(f.map.size,1)
  await assert.rejects(f.open().reconcile(async()=>({policy:'BAD',sequence:0}),()=>true))
  assert.equal(f.map.size,1)
  await f.open().reconcile(send,()=>true)
  assert.equal(f.map.size,0)
})

test('BC-065 malformed and expired boundaries cannot produce requests',async()=>{
  const f=create()
  await f.record()
  f.advance()
  await f.open().reconcile(assert.fail,()=>true)
  assert.equal(f.map.size,0)
  await f.record()
  const [[key,raw]]=f.map.entries()
  f.map.set(key,JSON.stringify({...JSON.parse(raw),kinds:['INVALID']}))
  await f.open().reconcile(assert.fail,()=>true)
  assert.equal(f.map.size,0)
})
