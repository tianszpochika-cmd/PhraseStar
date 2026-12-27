// Read-only after running the dedicated workflow and risk fixtures.
import assert from 'node:assert/strict'
import {localClient} from '../../../scripts/dev/local-learner.mjs'
import {checkDocker,containers} from '../../../scripts/dev/windows/local.mjs'
import {readFileSync} from 'node:fs'
assert.deepEqual(process.argv.slice(2),['--verify'])
checkDocker()
assert(containers(['mysql']).mysql.healthy)
const reviewer=localClient()
const student=localClient()
const checks=[]
let phase='fixture'
try {
  for (const alias of ['ops-reviewer','shop-lab']) {
    const fixture=JSON.parse(readFileSync('.runtime/local-accounts/'+alias+'.json','utf8'))
    assert.ok(fixture.identifier.startsWith('lab-'+alias+'-') && fixture.identifier.endsWith('@local.invalid'))
  }
  await reviewer.start('ops-reviewer')
  await student.start('shop-lab')
  for(const [kind,field,id] of [['ops','cases','caseId'],['recovery','tasks','jobId']]) {
    phase=kind
    const path='/admin/'+kind+'/local-lab'
    const all=await reviewer.readPage(path+'?pageSize=100')
    const expected=all.data[field].map(item=>item[id])
    assert.ok(expected.length>=2)
    let cursor=''
    const actual=[]
    for (let n=0;n<Math.min(expected.length,6);n++) {
      const result=await reviewer.readPage(path+'?pageSize=1'+(cursor?'&cursor='+encodeURIComponent(cursor):''))
      const {data,meta}=result
      assert.equal(data[field].length,1)
      assert.equal(meta.pageSize,1)
      assert.equal(meta.hasMore,!!meta.nextCursor)
      assert.equal(meta.hasMore,n+1<expected.length || all.meta.hasMore)
      assert.ok(!Object.hasOwn(data,'nextCursor'))
      actual.push(data[field][0][id])
      if (meta.hasMore) assert.match(meta.nextCursor,/^[a-zA-Z0-9._:-]{8,512}$/)
      cursor=meta.nextCursor
    }
    assert.deepEqual(actual,expected.slice(0,actual.length))
    assert.equal(new Set(actual).size,actual.length)
    for(const query of ['?cursor=not-a-cursor','?pageSize=101','?pageSize=0']) {
      await reviewer.call('GET',path+query,undefined,[400])
    }
    await student.call('GET',path+'?pageSize=1',undefined,[403])
    checks.push({kind,pages:actual.length,invalidRejected:3,forbidden:1})
  }
  console.log(JSON.stringify({result:'PASS',checks}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',phase,name:error.name,status:reviewer.calls.at(-1)?.status,
    line:error.stack?.split('\n').find(row=>row.includes('local-operations-pages.mjs:'))}))
  process.exitCode=1
} finally {
  await Promise.all([reviewer.finish(),student.finish()])
}
