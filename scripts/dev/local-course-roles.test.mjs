import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { courseActors, itemActors, outlineActors, scopedRestore } from './local-course-roles.mjs'
const hash=value=>createHash('sha256').update(value).digest('hex')
test('each dedicated actor can restore only its immutable minimal grants and original permission digest',()=>{
  assert.equal(new Set(itemActors.map(([name])=>name)).size,4)
  for(const roster of [courseActors,itemActors,outlineActors])for(const [alias,permission] of roster) {
    const address='lab-'+alias+'-0123456789@local.invalid'
    const proof={version:1,alias,permission,owner:hash('owner'),original:hash('before'),marker:hash(address)}
    const query=scopedRestore(alias,permission,proof,address)
    assert(query.includes('AND BINARY LEFT(permissions,')&&query.includes('SHA2(SUBSTRING(permissions,'))
    assert(query.includes(proof.owner)&&query.includes(proof.original))
    assert.equal(permission.split(',').filter(p=>p.startsWith('content:')).length,1)
    if(roster===outlineActors)assert(!permission.includes('admin.content.'))
    for(const [other,grant] of itemActors)if(alias!==other){
      assert.throws(()=>scopedRestore(alias,grant,{...proof,permission:grant},address))
    }
    for(const value of [permission+',admin.audit.read',permission+',content:write','admin.dashboard.read']){
      assert.throws(()=>scopedRestore(alias,value,{...proof,permission:value},address))
    }
    assert.throws(()=>scopedRestore(alias,permission,{...proof,marker:hash('unrelated')},address))
  }
})
