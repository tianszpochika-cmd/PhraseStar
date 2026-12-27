import test from 'node:test'
import assert from 'node:assert/strict'
import '../../scripts/dev/register-typescript.mjs'
const {readCatalogPages}=await import('../../packages/api-client/src/study-round.ts')
const path='/content/learner/catalog?contentLocale=en-US'
const page=(code,cursor=null)=>({data:[{contentCode:code,title:code,contentType:'COURSE_UNIT',contentLocale:'en-US',
  targetLevel:'A2',availability:'PUBLISHED',contentVersionId:34}],meta:{pageSize:1,hasMore:!!cursor,nextCursor:cursor}})
test('L28-02 read through opaque cursors, retaining the filter and the last page',async()=>{
  const calls=[]
  const result=await readCatalogPages(path,async url=>{
    calls.push(url)
    return calls.length===1?page('first','opaque:cursor'):page('second')
  },()=>true)
  assert.deepEqual(calls,[path,path+'&cursor=opaque%3Acursor&pageSize=100'])
  assert.deepEqual(result.items.map(i=>i.contentCode),['first','second'])
  const old={data:{items:[{contentCode:'stable'}]}}
  assert.equal(await readCatalogPages(path,async()=>old,()=>true),old)
})
test('L28-02 never hand partial or mixed data to the learner',async()=>{
  for(const invalid of [null,{data:{items:[]},meta:{nextCursor:'opaque:cursor'}},{error:{code:'FORBIDDEN'}},
    {data:[{}],meta:page('a').meta},{...page('a'),meta:{pageSize:true,hasMore:false}}]) {
    await assert.rejects(readCatalogPages(path,async()=>invalid,()=>true))
  }
  for(const next of [page('second','opaque:cursor'),page('first'),{data:[],meta:{hasMore:true}},
    {data:{items:[]}}, {data:[],meta:{pageSize:101,hasMore:false}}, {...page('second'),meta:{pageSize:2,hasMore:true,nextCursor:null}}]){
    let i=0
    await assert.rejects(readCatalogPages(path,async()=>i++?next:page('first','opaque:cursor'),()=>true))
  }
  let live=true
  await assert.rejects(readCatalogPages(path,async()=>{live=false;return page('first')},()=>live),/ACCOUNT_CHANGED/)
  await assert.rejects(readCatalogPages(path,async()=>{throw Error('403')},()=>true),/403/)
})
