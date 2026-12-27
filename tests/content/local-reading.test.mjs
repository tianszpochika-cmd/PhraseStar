import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function module(path, dependencies={}) {
  const source=readFileSync(new URL('../../'+path,import.meta.url),'utf8')
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const exports={}
  new Function('require','exports',js)(name=>{assert(Object.hasOwn(dependencies,name));return dependencies[name]},exports)
  return exports
}
const reader=module('packages/domain/src/local-reading.ts',{
  './local-workbook':module('packages/domain/src/local-workbook.ts'),
  '../../api-client/src/verified-practice':module('packages/api-client/src/verified-practice.ts'),
})
const pin={articleId:9,contentVersionId:17}
const practiceRef={contentVersionId:17,contentCode:'lab.practice.workbook.b1.1',questionItemId:'43'}
const article={...pin,title:'A walk',cefrLevel:'B1',practiceRef,blocks:[
  {blockId:'block-1',blockIndex:0,text:'We walk home.',translation:'我们步行回家。'},
  {blockId:'block-2',blockIndex:1,text:'It rains.',translation:'下雨了。'},
]}
const questions=[{...pin,practiceRef,questionId:43,stemText:'How do they get home?',evidenceBlockId:'block-1',
  options:[{optionCode:'a',label:'On foot'}, {optionCode:'b',label:'By bus'}]}]
const position={...pin,revision:7,blockId:'block-2'}
const vocabularyId='lv_'+'e'.repeat(32)
const dictionary={vocabularyId,contentVersionId:17,lemma:'walk',tokenId:'walk',meaningCn:'步行'}
const session='asess_'+'1'.repeat(32),reportId='rpt_'+'b'.repeat(32)
const review={data:{reportId,review:{status:'READY',items:[{itemId:43,outcome:'FULL',answerOptionId:'a',selectedOptionId:'a',
  options:questions[0].options.map(o=>({optionId:o.optionCode,label:o.label}))}]}}}
function init(handle=()=>undefined) {
  const io=[]
  const state=reader.readerState()
  const desk=reader.readingDesk(state,{allowed:()=>true,call:async(path,method='GET',body,key)=>{
    io.push({path,method,body,key})
    const override=handle({path,method,body,key})
    if(override!==undefined)return override
    if(path==='/reading/articles/9')return {data:structuredClone(article)}
    if(path.startsWith('/reading/questions?'))return {data:{items:structuredClone(questions)}}
    if(path.startsWith('/learning/reading/local/progress?'))return {data:position}
    if(path.startsWith('/reading/articles/9/dictionary?'))return {data:dictionary}
    if(path.startsWith('/assessment/reports/'))return review
    if(path==='/assessment/sessions')return {data:{sessionId:session,status:'IN_PROGRESS',stateVersion:1,
      mode:'PRACTICE',pin:{pinStatus:'PINNED',contentCode:practiceRef.contentCode,contentVersionId:17},
      items:[{itemType:'READING',itemId:43,options:review.data.review.items[0].options}]}}
    if(path==='/assessment/sessions/'+session+'/attempts')return {data:{reportId,itemCount:1,sessionId:session}}
    assert.fail('unexpected call')
  }})
  return {desk,state,io}
}
test('versioned bookmarks restore without writes and update only on confirmed CAS',async()=>{
  const {desk,state,io}=init(x=>x.method==='PUT'?{data:{...pin,revision:8,blockId:'block-1'}}:undefined)
  await desk.open(article)
  assert.equal(state.index,1)
  assert(io.every(x=>x.method==='GET'))
  await desk.move(0)
  assert.equal(state.index,0)
  assert.deepEqual(io.at(-1).body,{...pin,blockId:'block-1',expectedRevision:7})
  assert(io.at(-1).key.length>=16)
})
test('rights loss, wrong question pin and concurrent bookmark edits discard stale text',async()=>{
  for(const status of [401,403,404,409,410]) {
    const {desk,state}=init(x=>x.method==='PUT'?Promise.reject({status}):undefined)
    await desk.open(article)
    await desk.move(0)
    assert.equal(state.article,undefined)
    assert.equal(state.questions.length,0)
    assert(state.error)
  }
  const {desk,state}=init(x=>x.path.startsWith('/reading/questions')?{data:{items:[{...questions[0],contentVersionId:18}]}}:undefined)
  await desk.open(article)
  assert.equal(state.error,'changed')
  assert.equal(state.article,undefined)
})
test('a hidden route cannot repopulate its content after delayed reads',async()=>{
  const {desk,state,io}=init()
  const pending=desk.open(article)
  desk.suspend()
  await pending
  assert.equal(state.article,undefined)
  assert.equal(io.length,1)
})
test('words preserve punctuation, require the article pin and call the exact collection before and after edits',async()=>{
  const sample="Can't we cross the bridge?"
  assert.equal(reader.wordPieces(sample).map(p=>p.value).join(''),sample)
  let saved=false
  const {desk,state,io}=init(x=>{
    if(x.path.startsWith('/vocab/library?'))return {data:saved?[{entryId:11,item:{itemType:'VOCAB',vocabId:vocabularyId},collectionStatus:'NEW_WORD'}]:[]}
    if(x.path.startsWith('/vocab/library/entries')) {saved=x.method==='POST';return {data:{}}}
  })
  await desk.open(article)
  await desk.move(1)
  await desk.lookup('walk')
  assert(!state.word.entry)
  await desk.toggle()
  assert.equal(state.word.entry.entryId,11)
  await desk.toggle()
  assert(!state.word.entry)
  const edits=io.filter(x=>x.method!=='GET')
  assert.deepEqual(edits[0].body,{itemType:'VOCAB',vocabularyId,sourceType:'READING',collectionStatus:'NEW_WORD'})
  assert.equal(edits[1].path,'/vocab/library/entries/11')
  assert.equal(edits[1].method,'DELETE')
  assert(io.filter(x=>x.path.startsWith('/vocab/library?')).every(x=>x.path.includes('itemId='+vocabularyId)))
})
test('an absent lemma remains distinct from loss of article access',async()=>{
  let expired=false
  const {desk,state}=init(x=>x.path.includes('dictionary')?Promise.reject({status:404}):
    expired&&x.path==='/reading/articles/9'?Promise.reject({status:403}):undefined)
  await desk.open(article)
  await desk.lookup('rains')
  assert.equal(state.missing,'rains')
  expired=true
  await desk.lookup('rains')
  assert.equal(state.article,undefined)
  assert.equal(state.error,'denied')
})
test('owner score and evidence appear only after a pinned one-item submission',async()=>{
  const {desk,state,io}=init()
  await desk.open(article)
  const q=state.questions[0]
  assert.equal(reader.evidenceIndex(article,q),-1)
  await desk.answer(q,'a')
  assert.equal(q.review?.correct,true)
  assert.equal(reader.evidenceIndex(article,q),0)
  assert.equal(reader.evidenceIndex({...article,contentVersionId:19},q),-1)
  await desk.answer(q,'b')
  assert.equal(io.filter(x=>x.method==='POST').length,2)
  assert.deepEqual(io.find(x=>x.path==='/assessment/sessions').body.itemIds,[43])
  assert.equal(io.find(x=>x.path.endsWith('/attempts')).body.submissionDigest.length,64)
})
test('reader annotations retain only closed metadata, independent notes and a scoped block digest',()=>{
  const notes=JSON.parse(readFileSync(new URL('../../services/content-service/src/main/resources/local-reading-notes.json',import.meta.url)))
  assert.equal(Object.keys(notes).length,181)
  for(const [key,note] of Object.entries(notes)) {
    assert.match(key,/^lab[.]practice[.]workbook[.][abc][12][.][1-9][0-9]?$/)
    assert.deepEqual(Object.keys(note).sort(),['blockId','digest','end','explanation','start'])
    assert.match(note.digest,/^[a-f0-9]{64}$/)
    assert(note.start>=0&&note.end>note.start)
    assert.match(note.explanation,/\p{Script=Han}/u)
  }
})
