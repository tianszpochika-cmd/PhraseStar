// L51. Synthetic owners only. No raw responses, cookies, account values, or session identifiers in the report.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {localClient} from './local-learner.mjs'
import {local,safeDirectory} from './windows/local.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
const clients=Array.from({length:3},()=>localClient({correlate:true}))
const [owner,otherDevice,other]=clients
const fixture=()=> 'diag-'+randomBytes(7).toString('hex')
const calls=()=>clients.flatMap(c=>c.calls)
const results={checks:[],requests:0}
const check=(ok,name)=>{assert(ok,name);results.checks.push(name)}
let stage='initial'
const me='/iam/principal/me'
function diagnosticLines() {
  safeDirectory(local)
  const session=readFileSync(join(local,'active'),'utf8')
  assert.match(session,/^[a-f0-9-]{36}$/)
  const dir=join(local,session)
  safeDirectory(dir)
  return readFileSync(join(dir,'services.log'),'utf8').split(/\r?\n/).filter(line=>line.includes('local_session service='))
}
const lookup=(lines,row,service)=>lines.find(line=>line.includes('service='+service+' ') &&
  line.includes('requestId='+row.requestId+' traceId='+row.traceId+' '))
async function bundle(client) {
  return Promise.all(['/learner/home','/content/learner/catalog','/learning/today'].map(route=>client.call('GET',route)))
}
try {
  stage='registration'
  const name=fixture()
  await owner.start(name,{verifyRegistrationReplay:true})
  check(owner.calls.filter(c=>c.status===201).length===2,'registration replay')
  await owner.qualify()
  const first=await owner.call('GET',me)
  check(first.status==='ACTIVE' && first.consentState.accepted,'adult and consent')
  stage='new-device'
  await otherDevice.start(name)
  const device=await otherDevice.call('GET',me)
  check(first.principalId===device.principalId && first.sessionId!==device.sessionId && first.deviceId!==device.deviceId,'two devices')
  stage='concurrent'
  const begin=owner.calls.length
  await Promise.all([bundle(owner),bundle(otherDevice)])
  const observed=owner.calls.slice(begin)
  check(observed.length===3 && observed.every(c=>c.status===200 && c.echoed),'parallel read correlation')
  stage='rotation'
  for(let n=0;n<3;n++){
    await Promise.all([owner,otherDevice].map(c=>c.call('POST','/auth/token/refresh')))
    const pair=await Promise.all([owner.call('GET',me),otherDevice.call('GET',me)])
    check(pair[0].sessionId===first.sessionId && pair[1].sessionId===device.sessionId,'rotation '+(n+1))
  }
  stage='change-owner'
  await other.start(fixture())
  await other.qualify()
  const second=await other.call('GET',me)
  check(second.principalId!==first.principalId && second.sessionId!==first.sessionId,'owner isolation')
  stage='revoke-one'
  await owner.call('POST','/iam/devices/'+encodeURIComponent(device.deviceId)+'/kickout',{},[200,202,204])
  await otherDevice.call('GET','/learner/home',undefined,[401])
  const denied=otherDevice.calls.at(-1)
  await otherDevice.call('POST','/auth/token/refresh',undefined,[401])
  check(denied.echoed && otherDevice.calls.at(-1).status===401,'revocation enforced')
  await bundle(owner)
  check((await other.call('GET',me)).principalId===second.principalId,'independent identity unaffected')
  await Promise.all([owner.finish(),other.finish()])
  stage='logs'
  let lines
  for(let n=0;n<25;n++){
    lines=diagnosticLines()
    if(lookup(lines,denied,'gateway') && lookup(lines,observed[0],'iam'))break
    await wait(200)
  }
  const rejected=lookup(lines,denied,'gateway')
  check(rejected?.includes('status=401') && rejected.includes('stage=IAM') && rejected.includes('verdict=REFUSED'),'correlated live denial')
  for(const row of observed) {
    const gateway=lookup(lines,row,'gateway')
    check(gateway?.includes('status=200 stage=VERIFIED verdict=ACTIVE iamStatus=200') &&
        lookup(lines,row,'iam')?.includes('status=200'),'gateway and IAM '+row.route)
  }
  const auth=calls().filter(c=>c.route.startsWith('/auth/'))
  check(auth.every(row=>row.echoed && lookup(lines,row,'iam')?.includes('status='+row.status+' ')),'all IAM lifecycle receipts')
  check(new Set(calls().map(row=>row.requestId)).size===calls().length,'distinct correlation per call')
  results.requests=calls().length
  results.sample=[...observed,denied].map(({status,elapsedMs,requestId,traceId})=>({status,elapsedMs,requestId,traceId}))
  console.log(JSON.stringify({result:'PASS',...results}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',stage,checks:results.checks,name:error.name,
    last:clients.map(c=>{const v=c.calls.at(-1);return v && [v.status,v.elapsedMs,v.requestId,v.traceId,v.echoed]}),
    line:error.stack?.match(/local-auth-lifecycle[.]mjs:(\d+)/)?.[1]}))
  process.exitCode=1
} finally {
  await Promise.allSettled([owner.finish(),other.finish()])
}
