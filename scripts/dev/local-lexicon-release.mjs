// L53. Verified synthetic local release only. All editorial rows remain DRAFT.
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {localClient} from './local-learner.mjs'
import {checkDocker,containers,preparePrivateDirectory,run,withLifecycleLock} from './windows/local.mjs'
import {courseActors,grantCourseRole,verifyActors} from './local-course-roles.mjs'
import {gatewayOrigin} from './local-iam.mjs'

const [mode,...extra]=process.argv.slice(2)
assert(!extra.length && ['--preflight','--publish','--verify','--withdraw'].includes(mode))
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
checkDocker()
const db=containers(['mysql']).mysql
assert.ok(db.healthy)
const sql=(schema,input)=>{
  assert(['content_service','iam_service'].includes(schema))
  return run('docker',['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB --raw --default-character-set=utf8mb4 '+schema],{input})
}
const read=statement=>sql('content_service','START TRANSACTION READ ONLY;\n'+statement+';\nCOMMIT;')
const sha=value=>createHash('sha256').update(value).digest('hex')
const expected='db9036d7cd69316c5e94850c356ceacd1bfbe0560cb14ce123ef75390f6f4d7c'
const book='bd7f7275663b3cf9a5b0581b73a55364e04b06e8bfd05fa094dc6149df95816b'
const sourceDigest=sha('LOCAL-TEST-ONLY|lexicon-v1|'+expected+'|'+book)
const path='/admin/content-commands/curriculum/lexicon'
const search='/content/learner/lexicon/search'
const client=localClient({correlate:true})
let stage='scope'
function pin(){
  const rows=read("SELECT LOWER(headword),SHA2(CAST(fields_json AS CHAR CHARACTER SET utf8mb4),256) FROM lexeme "+
    "WHERE tenant_id='platform' AND pack_code LIKE 'VOCAB-EN-LAB-%' AND availability='DRAFT' "+
    "AND fields_json->>'$.licenseCode'='PENDING-REVIEW' ORDER BY BINARY LOWER(headword)").trim().split(/\r?\n/)
  assert.equal(rows.length,5000)
  assert.equal(sha(rows.join('\n')),expected)
  return new Set(rows.map(r=>r.split('\t')[0]))
}
async function release(){
  preparePrivateDirectory()
  assert.equal(verifyActors(sql,{requireAll:true}).verified,4)
  const heads=pin()
  if(mode==='--publish'||mode==='--preflight'){
    checkBook()
    if(mode==='--preflight')return {heads:heads.size,roles:4}
  }
  const [alias,permission]=courseActors.find(([,p])=>p==='content:publish')
  const cleanups=[]
  let result
  try {
    if(mode==='--verify'){
      stage='learner'
      await client.start('lex-'+randomBytes(6).toString('hex'))
      await client.qualify()
      await client.call('GET',path,undefined,[403])
      const words=new Set(),ids=new Set(),levels=new Set()
      let cursor='',revision,examples=0,forms=0,derivations=0,synonyms=0,confusables=0,definitionEn=0,pages=0
      do{
        stage='read-page-'+pages
        const query=search+'?pageSize=100'+(cursor?'&cursor='+encodeURIComponent(cursor)+'&revision='+revision:'')
        const page=await client.call('GET',query,undefined,[200],undefined,undefined,undefined,true)
        revision??=page.data.revision
        assert.equal(page.data.revision,revision)
        assert.equal(page.data.total,5000)
        assert.equal(page.meta.pageSize,100)
        assert.equal(page.data.items.length,100)
        for(const item of page.data.items){
          assert(heads.has(item.word)&&item.vocabularyId==='lv_'+sha('trial-en|'+item.word).slice(0,32))
          assert(item.meaningCn && item.partOfSpeech && item.collocations.length && item.examples.length===2)
          assert(item.examples.every(e=>e.en && e.cn && Object.keys(e).length===2))
          assert(!/answerRule|correctOption|author|credential|editor|sourceCode|licenseCode/.test(JSON.stringify(Object.keys(item))))
          ids.add(item.vocabularyId);words.add(item.word);levels.add(item.level)
          examples+=item.examples.length
          for(const key of ['forms','derivations','synonyms','confusables'])assert(Array.isArray(item[key]))
          forms+=+!!item.forms.length;derivations+=+!!item.derivations.length
          synonyms+=+!!item.synonyms.length;confusables+=+!!item.confusables.length;definitionEn+=+!!item.definitionEn
        }
        cursor=page.meta.nextCursor
        assert.equal(page.meta.hasMore,!!cursor)
        assert(++pages<=50)
        if(pages===1){
          await client.call('GET',search+'?q=apple&cursor='+encodeURIComponent(cursor),undefined,[409])
          await client.call('GET',search+'?revision='+(revision+1),undefined,[409])
        }
      }while(cursor)
      assert.deepEqual([words.size,ids.size,examples,pages,levels.size],[5000,5000,10000,50,6])
      assert.equal(read("SELECT COUNT(*) FROM content_local_lexicon_entry WHERE source_digest='"+sourceDigest+"'"),'5000')
      result={pages,words:words.size,examples,levels:levels.size,forms,derivations,synonyms,confusables,definitionEn,revision}
    } else {
      stage='publisher'
      await client.start(alias)
      const {principalId}=await client.call('GET','/iam/principal/me')
      await client.call('GET',path,undefined,[403])
      await client.finish()
      grantCourseRole(sql,cleanups,alias,permission,principalId)
      await client.start(alias)
      const state=await client.call('GET',path)
      assert.equal(state.sourceDigest,sourceDigest)
      const enabled=mode==='--publish'
      if(state.available!==enabled){
        stage='submit'
        const key=randomUUID()
        const body={action:enabled?'PUBLISH_TRIAL':'WITHDRAW_TRIAL',sourceDigest,expectedRevision:state.revision}
        const receipt=await client.call('POST',path,body,[200],key)
        stage='receipt'
        assert.equal(receipt.revision,state.revision+1)
        assert.deepEqual(await client.call('POST',path,body,[200],key),receipt)
        await client.call('POST',path,body,[409])
        await client.call('POST',path,{...body,expectedRevision:receipt.revision},[409],key)
      }
      const active=await client.call('GET',path)
      assert.equal(active.available,enabled)
      assert.equal(active.size,enabled?5000:0)
      result={revision:active.revision,enabled,size:active.size,previousRevision:state.revision}
    }
    return result
  } catch(error) {
    const {status,requestId,traceId,elapsedMs}=client.calls.at(-1)??{}
    console.error(JSON.stringify({stage,status,requestId,traceId,elapsedMs}))
    throw error
  } finally {
    const closed=await Promise.allSettled([...cleanups.map(async undo=>undo()),client.finish()])
    assert.equal(verifyActors(sql,{requireAll:true}).verified,4)
    assert.equal(pin().size,5000)
    assert(closed.every(c=>c.status==='fulfilled'))
  }
}
function checkBook(){
  assert.equal(read("SELECT SHA2(v.book_json,256) FROM content_local_outline_version v JOIN content_local_outline o ON v.version_no=o.active_version"),book)
}
try {
  const result=await withLifecycleLock(release)
  console.log(JSON.stringify({result:'PASS',mode,...result}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',mode,stage,name:error.name,
    line:error.stack?.match(/local-lexicon-release[.]mjs:(\d+)/)?.[1]}))
  process.exitCode=1
}
