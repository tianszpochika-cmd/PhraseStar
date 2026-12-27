import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {coldDirectory,volumeGuard} from './cold-volumes.mjs'
import {originalIds} from './rehearsal.mjs'
import {infra,rehearsalName,validateRehearsalMounts,withLifecycleLock} from './local.mjs'

const id=randomUUID()
const project=rehearsalName(id)
test('L20-03 lifecycle operations on the same Windows checkout are mutually exclusive',
  {skip:process.platform!=='win32'},async()=>{
    await withLifecycleLock(async()=>{
      await assert.rejects(withLifecycleLock(assert.fail),/in progress/)
    })
    await withLifecycleLock(()=>true)
  })
function example() {
  const config={name:project,networks:{private:{name:project+'_private'}},volumes:{},services:{}}
  for(const key of infra.requiredDependencies) {
    const source='yuxuexing-'+key
    config.volumes[source]={name:project+'_'+source}
    const target={mysql:'/var/lib/mysql',redis:'/data',minio:'/data',kafka:'/tmp/kraft-combined-logs'}[key]
    config.services[key]={volumes:[{type:'volume',source,target}]}
  }
  return config
}
test('L20-03 fresh and cold restore targets are scoped to a generated id',()=>{
  assert(coldDirectory(id).endsWith('cold-'+id))
  for(const bad of ['../'+id,'-',id+' ',id+'/../'+id,'C:/other','yuxuexing-local']) {
    assert.throws(()=>coldDirectory(bad))
  }
  validateRehearsalMounts(example(),project)
  for (const change of [
    c=>{c.volumes['yuxuexing-mysql'].external=true},
    c=>{c.services.mysql.volumes[0].type='bind'},
    c=>{c.services.mysql.volumes[0].target='/wrong'},
    c=>{c.volumes['yuxuexing-minio'].driver='other'},
    c=>{c.services.redis.volumes[0].source='yuxuexing-minio'},
    c=>{c.networks.private.name='yuxuexing-local'},
    c=>{c.services.kafka.network_mode='host'},
    c=>{c.services.other={volumes_from:['mysql']}},
  ]) {
    const config=example()
    change(config)
    assert.throws(()=>validateRehearsalMounts(config,project))
  }
})
test('L20-03 physical backups require named, local Compose storage; never adopt replacements',()=>{
  const v={Name:project+'_yuxuexing-kafka',Driver:'local',
    Labels:{'com.docker.compose.project':project,'com.docker.compose.volume':'yuxuexing-kafka'}}
  assert.equal(volumeGuard(v,project,'kafka'),v.Name)
  assert.throws(()=>volumeGuard({...v,Driver:'nfs'},project,'kafka'))
  assert.throws(()=>volumeGuard({...v,Options:{device:'/other'}},project,'kafka'))
  assert.throws(()=>volumeGuard(v,'yuxuexing-local','kafka'))
  const original=Object.fromEntries(infra.requiredDependencies.map((key,i)=>[key,{image:key,id:String(i).repeat(64)}]))
  assert.equal(originalIds(original,original).length,4)
  assert.throws(()=>originalIds(original,{...original,kafka:original.mysql}))
})
