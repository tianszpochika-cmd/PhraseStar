// Stop the managed applications first. All four durable stores are captured
// at rest. Restores are restricted to new, randomly named Compose volumes.
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {docker,infra,local,readJson,rehearsalName,run,safeDirectory} from './local.mjs'

const roles = { mysql:'/var/lib/mysql', redis:'/data', kafka:'/tmp/kraft-combined-logs', minio:'/data' }
const origin='yuxuexing-local'
const tarOptions={timeout:600000,maxBuffer:1024*1024}
const nameOf=(project,role)=>project+'_yuxuexing-'+role
const record=(dir,key,data)=>fs.writeFileSync(path.join(dir,key),JSON.stringify(data),{flag:'wx',mode:0o600})
export function coldDirectory(id) {
  rehearsalName(id)
  return path.join(local,'cold-'+id)
}
async function digest(file) {
  const hash=createHash('sha256')
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}

export function volumeGuard(info,project,role) {
  assert(Object.hasOwn(roles,role))
  assert.equal(info.Name,nameOf(project,role))
  assert.equal(info.Driver,'local')
  assert(!Object.keys(info.Options??{}).length,'Refusing remapped storage')
  assert.equal(info.Labels?.['com.docker.compose.project'],project)
  assert.equal(info.Labels?.['com.docker.compose.volume'],'yuxuexing-'+role)
  return info.Name
}
function offlineVolume(project,role) {
  const name=nameOf(project,role)
  const [info]=JSON.parse(docker('volume','inspect',name))
  assert.equal(docker('ps','-q','--filter','volume='+name),'','A process still uses the volume')
  return volumeGuard(info,project,role)
}
function tar(image,volume,action,file) {
  const write=action==='restore'
  const instructions={
    backup:['tar','--sparse','--numeric-owner','-cf','-','-C','/snapshot','.'],
    restore:['sh','-ec','test -z "$(ls -A /snapshot)" && exec tar --numeric-owner -xpf - -C /snapshot'],
    compare:['tar','--numeric-owner','-df','-','-C','/snapshot'],
  }
  assert(Object.hasOwn(instructions,action) && /^sha256:[0-9a-f]{64}$/.test(image))
  const [entrypoint,...args]=instructions[action]
  const fd=fs.openSync(file,action==='backup'?'wx':'r',0o600)
  try {
    run('docker',['run','--rm','-i','--network','none','--read-only','--tmpfs','/var/lib/mysql',
      '--mount','type=volume,source='+volume+',target=/snapshot,volume-nocopy'+(write?'':',readonly'),
      '--entrypoint',entrypoint,image,...args],
      {...tarOptions,stdio:action==='backup'?['ignore',fd,'pipe']:[fd,'ignore','pipe']})
    if (action==='backup') fs.fsyncSync(fd)
  } finally { fs.closeSync(fd) }
}
export function preflightStorage(original) {
  assert.deepEqual(Object.keys(roles).sort(),[...infra.requiredDependencies].sort())
  for (const [role,target] of Object.entries(roles)) {
    const [details]=JSON.parse(docker('inspect',original[role].id))
    const volume=nameOf(origin,role)
    const mount=details.Mounts.filter(m=>m.Destination===target)
    assert.equal(mount.length,1)
    assert.equal(mount[0].Type,'volume')
    assert.equal(mount[0].Name,volume)
    if(role==='kafka') assert(details.Config.Env.includes('KAFKA_LOG_DIRS='+target))
    volumeGuard(JSON.parse(docker('volume','inspect',volume))[0],origin,role)
    assert.equal(docker('ps','--no-trunc','-q','--filter','volume='+volume),details.Id)
  }
}
export async function saveCold(original) {
  const id=randomUUID()
  const dir=coldDirectory(id)
  fs.mkdirSync(dir,{mode:0o700})
  const stores={}
  for(const role of Object.keys(roles)) {
    const file=path.join(dir,role+'.tar')
    const volume=offlineVolume(origin,role)
    tar(original.mysql.image,volume,'backup',file)
    tar(original.mysql.image,volume,'compare',file)
    const bytes=fs.statSync(file).size
    assert(bytes>0)
    stores[role]={image:original[role].image,sha256:await digest(file),bytes}
  }
  record(dir,'receipt.json',{version:1,id,stores})
  return {backupId:id,bytes:Object.values(stores).reduce((n,x)=>n+x.bytes,0),stores:Object.keys(stores)}
}
export async function inspectCold(id,original) {
  const dir=coldDirectory(id)
  safeDirectory(dir)
  const receipt=path.join(dir,'receipt.json')
  assert(fs.lstatSync(receipt).isFile())
  const info=readJson(receipt)
  assert(info.id===id && info.version===1)
  assert.deepEqual(Object.keys(info.stores).sort(),Object.keys(roles).sort())
  for (const role of Object.keys(roles)) {
    const file=path.join(dir,role+'.tar')
    const {bytes,sha256,image}=info.stores[role]
    const stat=fs.lstatSync(file)
    assert(stat.isFile() && stat.size===bytes && stat.nlink===1)
    assert.equal(image,original[role].image,'Store image changed')
    assert.equal(await digest(file),sha256,'Cold backup changed')
  }
}
export async function restoreCold(id,scope,original) {
  const target=rehearsalName(scope)
  await inspectCold(id,original)
  for(const role of Object.keys(roles)) {
    const dest=offlineVolume(target,role)
    const file=path.join(coldDirectory(id),role+'.tar')
    tar(original.mysql.image,dest,'restore',file)
    tar(original.mysql.image,dest,'compare',file)
  }
}
