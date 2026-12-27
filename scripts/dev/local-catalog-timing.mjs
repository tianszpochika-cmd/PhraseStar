// L31-02. Local, sequential, read-only timings. Keep the response body out of logs.
import { strict as assert } from 'node:assert'
import { performance } from 'node:perf_hooks'
import { createHash } from 'node:crypto'
import { gatewayOrigin } from './local-iam.mjs'
import { catalogReadback } from '../content/catalog-readback.mjs'
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
assert.deepEqual(process.argv.slice(2),['--verify'])
const order=[]
let digest
const times={complete:[],page:[],filtered:[],detail:[]}
async function read(path){
  const reply=await fetch(gatewayOrigin+'/api/v1/public/content/'+path,{
    headers:{Accept:'application/json'},signal:AbortSignal.timeout(30000),redirect:'error'})
  assert.equal(reply.status,200)
  return reply.json()
}
const time=async(key,action)=>{
  const t=performance.now()
  const result=await action()
  const elapsed=Math.round(performance.now()-t)
  times[key].push(elapsed)
  return result
}
for(let round=0;round<6;round++){
  const all=await time('complete',()=>catalogReadback('catalog?pageSize=100',path=>time('page',()=>read(path))))
  assert.equal(all.items.filter(row=>row.contentCode.startsWith('lab.practice.')).length,271)
  assert.equal(all.pages,3)
  const version=createHash('sha256').update(JSON.stringify(all.items)).digest('hex')
  if(digest)assert.equal(version,digest)
  digest=version
  const a2=await time('filtered',()=>read('catalog?pageSize=100&contentLocale=en-US&targetLevel=A2'))
  assert(a2.data.every(c=>c.targetLevel==='A2'&&c.contentLocale==='en-US'))
  assert.equal(a2.data.filter(c=>c.contentCode.startsWith('lab.practice.')).length,58)
  const detail=await time('detail',()=>read('lab.practice.air'))
  assert.equal(detail.data.contentCode,'lab.practice.air')
  order.push(all.items.length)
}
const summary=values=>{
  const sorted=values.slice().sort((a,b)=>a-b)
  return {n:values.length,p50:sorted[Math.ceil(values.length*.5)-1],p95:sorted[Math.ceil(values.length*.95)-1],
    max:sorted.at(-1),over6s:values.filter(n=>n>6000).length}
}
console.log(JSON.stringify({result:'PASS',scope:'SEQUENTIAL_LOCAL_MS',digest,order,
  summary:Object.fromEntries(Object.entries(times).map(([k,v])=>[k,summary(v)])),times}))
