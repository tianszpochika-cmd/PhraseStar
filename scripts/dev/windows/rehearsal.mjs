// Whole-stack verification at the registered loopback ports. Never replace a
// container or a volume. The original applications must already be stopped.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {spawnSync} from 'node:child_process'
import {checkDocker,compose,containers,docker,infra,local,preparePrivateDirectory,readJson,rehearsalName,
  root,run,validateRehearsalMounts,verifyPorts} from './local.mjs'
import {inspectCold,preflightStorage,restoreCold,saveCold} from './cold-volumes.mjs'
import {ownerSchemas,requireOwners} from './mysql.mjs'

const commands=['cold-backup','verify-fresh','verify-cold']
const long={timeout:45*60_000}
function write(dir,file,value) {
  fs.writeFileSync(path.join(dir,file),JSON.stringify(value),{flag:'wx',mode:0o600})
}
function ports(original) {
  const p=spawnSync('pnpm.cmd',['ports:check'],{cwd:root,shell:true,encoding:'utf8',windowsHide:true})
  if(p.error) throw p.error
  verifyPorts(p.stdout,original)
}
function scopeFor(id) {
  const name=rehearsalName(id)
  const dir=path.join(local,name)
  fs.mkdirSync(dir,{mode:0o700})
  write(dir,'scope.json',{root,id,pid:process.pid})
  const env={...process.env,PHRASESTAR_REHEARSAL_ID:id,COMPOSE_PROJECT_NAME:name}
  // A fresh verification must not inherit experimental authorizations or clocks.
  for(const key of Object.keys(env)) {
    if (/^(IAM_PLATFORM_ADMIN_|LEARNING_.+CLOCK_|VITE_LOCAL_|LOCAL_REVIEW_|IAM_LOCAL_MAILPIT_|[A-Z_]+_LOCAL_[A-Z_]+_ENABLED$|LOCAL_[A-Z_]+_ENABLED$)/.test(key)) delete env[key]
  }
  Object.assign(env,{COMMERCE_PAYMENT_ENABLED:'false',COMMERCE_REAL_PROVIDERS_ENABLED:'false',
    COMMERCE_PAYMENT_ENVIRONMENT:'DISABLED'})
  const cli=(...args)=>run(process.execPath,['scripts/dev/windows-local.mjs',...args],{...long,env,stdio:'inherit'})
  const project=(...args)=>compose('-p',name,...args)
  validateRehearsalMounts(JSON.parse(project('config','--format','json')),name)
  assert.equal(project('ps','-aq'),'')
  for(const kind of ['network','volume']) {
    const names=docker(kind,'ls','--format','{{.Name}}').split(/\r?\n/)
    assert(!names.some(n=>n.startsWith(name+'_')),'Rehearsal resources are not empty')
  }
  return {name,dir,env,cli,project}
}
export function originalIds(original,current) {
  return infra.requiredDependencies.map(name=>{
    const id=original[name].id
    assert(/^[a-f0-9]{64}$/.test(id) && current[name].id===id,'Original container replaced')
    assert.equal(original[name].image,current[name].image)
    return id
  })
}
async function resumeOriginal(original) {
  const current=containers()
  originalIds(original,current)
  const stopped=Object.values(current).filter(row=>!row.running)
  if(stopped.length) docker('start',...stopped.map(row=>row.id))
  const end=Date.now()+180000
  for (;;) {
    const live=containers()
    originalIds(original,live)
    if(Object.values(live).every(row=>row.healthy && row.running)) return
    assert(Date.now()<end,'Original stores have not reached readiness')
    await wait(1500)
  }
}
function stopCopy(scope,active) {
  const app=active()
  if (app) {
    const marker=path.join(app,'rehearsal')
    assert(fs.existsSync(marker) && fs.readFileSync(marker,'utf8')===scope.name,'A different session now owns the ports')
    try { scope.cli('stop') }
    catch (error) { if (active()) throw error }
    assert(!active(),'A rehearsal process is still using the ports')
  }
  const ids=scope.project('ps','-q',...infra.requiredDependencies).split(/\s+/).filter(Boolean)
  if(ids.length) {
    const details=JSON.parse(docker('inspect',...ids))
    const verified=details.map(r=>{
      const labels=r.Config.Labels
      assert.equal(labels['com.docker.compose.project'],scope.name)
      assert(infra.requiredDependencies.includes(labels['com.docker.compose.service']))
      assert(/^[a-f0-9]{64}$/.test(r.Id))
      return r.Id
    })
    docker('stop','--timeout','35',...verified)
  }
}
async function checkCopy(command,backupId,original,id,scope,active) {
  if(command==='verify-cold') {
    scope.project('create','--no-recreate',...infra.requiredDependencies)
    const ids=scope.project('ps','-a','-q',...infra.requiredDependencies).split(/\s+/).filter(Boolean)
    const copies=JSON.parse(docker('inspect',...ids))
    const targets={mysql:'/var/lib/mysql',redis:'/data',kafka:'/tmp/kraft-combined-logs',minio:'/data'}
    const seen=new Set()
    for (const copy of copies) {
      const role=copy.Config.Labels['com.docker.compose.service']
      assert(infra.requiredDependencies.includes(role) && !seen.has(role))
      assert.equal(copy.Config.Labels['com.docker.compose.project'],scope.name)
      assert.equal(copy.Image,original[role].image,'Restore image mismatch')
      const mount=copy.Mounts.find(m=>m.Destination===targets[role])
      assert(mount?.Type==='volume' && mount.Name===scope.name+'_yuxuexing-'+role)
      assert(!copy.State.Running)
      seen.add(role)
    }
    assert.equal(seen.size,infra.requiredDependencies.length)
    await restoreCold(backupId,id,original)
  }
  scope.cli('start',...(command==='verify-fresh'?['--bootstrap']:[]))
  const started=active()
  assert(started && fs.readFileSync(path.join(started,'rehearsal'),'utf8')===scope.name)
  const ready=readJson(path.join(started,'ready.json'))
  assert(ready.checks.length>=24 && ready.checks.every(c=>c.passed))
  const mysql=scope.project('ps','-q','mysql')
  assert(/^[a-f0-9]{64}$/.test(mysql) && mysql!==original.mysql.id)
  const schemas=ownerSchemas(mysql)
  requireOwners(schemas)
  const alias='cold-'+id.slice(0,12)
  const progress=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'15'],{
    env:scope.env,timeout:180000}))
  assert.equal(progress.result,'PASS')
  assert(progress.answered>=10 && progress.reviewed===progress.answered && progress.tasks>0)
  const evidence={mode:command,services:ready.checks.length,schemas:schemas.length,answered:progress.answered,
    reviewed:progress.reviewed,tasks:progress.tasks}
  write(scope.dir,'verified.json',evidence)
  return evidence
}
export async function rehearse(command,backupId,active) {
  assert(commands.includes(command) && (command==='verify-cold'?!!backupId:!backupId))
  assert(!process.env.PHRASESTAR_REHEARSAL_ID && !process.env.COMPOSE_PROJECT_NAME)
  assert(!active(),'First run local:windows stop to close the application session')
  preparePrivateDirectory()
  checkDocker()
  const original=containers()
  assert(infra.requiredDependencies.every(name=>original[name]?.healthy && original[name].running))
  ports(original)
  preflightStorage(original)
  if(command==='verify-cold') await inspectCold(backupId,original)
  const id=randomUUID()
  const scope=scopeFor(id)
  write(scope.dir,'original.json',original)
  console.log('Local check '+scope.name)
  const ids=originalIds(original,containers())
  assert(!active())
  let result
  const problems=[]
  try {
    docker('stop','--timeout','35',...ids)
    ports({})
    if(command==='cold-backup') result=await saveCold(original)
    else result=await checkCopy(command,backupId,original,id,scope,active)
  } catch (error) {
    problems.push(error)
  } finally {
    if(command!=='cold-backup') {
      try { stopCopy(scope,active) } catch (error) { problems.push(error) }
    }
    try {
      assert(!active(),'Cannot reconnect original stores to an active application')
      ports(containers())
      await resumeOriginal(original)
    } catch (error) { problems.push(error) }
  }
  if(problems.length) throw new AggregateError(problems,problems.map(e=>e.message).join(' / '))
  console.log(JSON.stringify({result:'PASS',originalStoresRestored:true,...result}))
}
