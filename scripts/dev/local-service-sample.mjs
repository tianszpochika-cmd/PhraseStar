// Session-scoped observer for the existing Windows launcher. No system-wide
// process inventory or application payloads are persisted.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync,writeFileSync,existsSync } from 'node:fs'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {setTimeout as wait} from 'node:timers/promises'
import {local,root,run,readJson,safeDirectory,infra} from './windows/local.mjs'

assert.equal(process.platform,'win32')
const minutes=Number(process.argv[2])
assert(process.argv.length===3 && Number.isSafeInteger(minutes) && minutes>=5 && minutes<=240)
const current=()=>readFileSync(join(local,'active'),'utf8')
const id=current()
assert(/^[a-f0-9-]{36}$/.test(id))
const dir=join(local,id)
safeDirectory(dir)
const registered=readJson(join(root,infra.portSource)).services
const roster=readJson(join(root,'config/v2-runtime-services.json')).services.filter(s=>s.profile!=='legacy-compatibility')
assert.equal(roster.length,15)
const launched=[...readFileSync(join(dir,'services.log'),'utf8').matchAll(/^started ([\w-]+) pid=(\d+) port=(\d+)\s*$/gm)]
assert.equal(launched.length,roster.length)
const targets=roster.map(row=>{
  const [,name,pid,port]=launched.find(match=>match[1]===row.id)
  assert.equal(Number(port),registered[row.portKey].port)
  return {name,pid:Number(pid)}
})
const memory=() => {
  const script='$ErrorActionPreference="Stop";Get-Process -Id '+targets.map(t=>t.pid).join(',')+
    ' | Select-Object Id,ProcessName,WorkingSet64,PrivateMemorySize64,TotalProcessorTime,@{N="start";E={$_.StartTime.ToUniversalTime().Ticks.ToString()}} | ConvertTo-Json -Compress'
  const rows=JSON.parse(run('powershell.exe',['-NoProfile','-NonInteractive','-Command',script]))
  return Object.fromEntries(targets.map(({name,pid})=>{
    const row=rows.find(r=>r.Id===pid)
    assert(row&&/^java(w)?$/i.test(row.ProcessName))
    return [name,{start:row.start,working:row.WorkingSet64,privateBytes:row.PrivateMemorySize64,cpuSeconds:row.TotalProcessorTime.TotalSeconds}]
  }))
}
function aggregate(samples,key) {
  const values=samples.map(s=>Object.values(s.processes).reduce((n,p)=>n+p[key],0))
  const mib=value=>Math.round(value/1048576)
  return {startMiB:mib(values[0]),endMiB:mib(values.at(-1)),peakMiB:mib(Math.max(...values))}
}
const samples=[]
const file=join(dir,'service-sample-'+randomUUID()+'.json')
const start=performance.now()
for(let index=0;index<=minutes;index++) {
  await wait(Math.max(0,start+index*60000-performance.now()))
  assert(current()===id && !existsSync(join(dir,'done')),'Managed application changed during observation')
  const processes=memory()
  if (samples.length) for (const name of Object.keys(processes)) assert.equal(processes[name].start,samples[0].processes[name].start)
  const before=performance.now()
  const check=JSON.parse(run(process.execPath,['scripts/dev/local-runtime-smoke.mjs'],{timeout:45000}))
  assert(check.checks.length===24&&check.checks.every(c=>c.passed))
  samples.push({at:new Date().toISOString(),checkMs:Math.round(performance.now()-before),processes})
  writeFileSync(file,JSON.stringify({minutes,complete:index===minutes,samples}),{mode:0o600,flag:index?'w':'wx'})
}
const delta=name=>Math.round((samples.at(-1).processes[name].privateBytes-samples[0].processes[name].privateBytes)/1048576)
const growth=targets.map(t=>({name:t.name,changeMiB:delta(t.name)})).sort((a,b)=>b.changeMiB-a.changeMiB)
console.log(JSON.stringify({result:'PASS',file,minutes,services:targets.length,observations:samples.length,checks:samples.length*24,
  elapsedSeconds:Math.round((performance.now()-start)/1000),privateMemory:aggregate(samples,'privateBytes'),
  workingSet:aggregate(samples,'working'),largestChanges:growth.slice(0,3)}))
