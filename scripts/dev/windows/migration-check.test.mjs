import {test} from 'node:test'
import assert from 'node:assert/strict'
import {migrationState} from './mysql.mjs'
import {ownerMigrationFiles,repositoryRoot} from '../../database/lib/migration-utils.mjs'
import {runtimeOwners} from '../../database/lib/owner-manifest.mjs'

test('all external service migration inventories have unique stable versions',()=>{
  const owners=runtimeOwners(repositoryRoot).filter(row=>row.migrationMode==='external')
  assert(owners.length>=13)
  for(const owner of owners) {
    const files=ownerMigrationFiles(owner)
    const history=files.map(file=>file.version+'\t'+file.checksum).join('\r\n')
    assert.deepEqual(migrationState(files,history),{pending:[],changed:[],unrecognized:[]})
  }
})

test('a pending ALTER, a changed checksum, an unknown or malformed history must not start',()=>{
  const files=[{version:'1',checksum:'a'.repeat(64)},{version:'3',checksum:'b'.repeat(64)}]
  const history='1\t'+'0'.repeat(64)+'\n2\t'+'c'.repeat(64)
  assert.deepEqual(migrationState(files,history),{pending:[3],changed:[1],unrecognized:[2]})
  assert.deepEqual(migrationState(files,'').pending,[1,3])
  assert.throws(()=>migrationState(files,'1\tadhoc'))
  assert.throws(()=>migrationState(files,history+'\n'+history))
  assert.throws(()=>migrationState([...files,files[0]],history))
})
