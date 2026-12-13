import test from 'node:test'
import assert from 'node:assert/strict'
import '../../scripts/dev/register-typescript.mjs'
const {
  getStudyMaterial, sendStudyAnswer, resumeQuestion, freshStudy, stateFor,
  studySummary, readingPrefs, workspaceFor, forgetWorkspace, requestStudyEntry, consumeStudyEntry, classifyStudyFailure,
}=await import('../../packages/api-client/src/study-round.ts')
const {suggestedMinutes}=await import('../../apps/learner-web/src/platform/goal-handoff.ts')
const {canPerform}=await import('../../apps/admin-web/src/domain/release-workspace.ts')
const q={code:'practice',version:1,item:55,stem:'?',options:[{key:'a',text:'A'},{key:'b',text:'B'}]}
const lesson={questions:{grammar:[q],word:[],reading:[]}}
const session={sessionId:'s',stateVersion:1,items:[{itemId:55,stem:'?',options:[{optionId:'a',label:'A'},{optionId:'b',label:'B'}]}]}
function start(){
 const state=freshStudy()
 resumeQuestion(state,lesson,'grammar',0)
 const answer=stateFor(state,q)
 answer.selection='a'
 return {state,answer}
}
function transport(send){
 let keys=0
 return {write:send,active:()=>true,newKey:()=>String(++keys)}
}
test('only a single supported public duration on login or registration can suggest a goal',()=>{
 for(const value of [5,15,30,45])assert.equal(suggestedMinutes('/register',new URLSearchParams('dailyMinutes='+value)),value)
 for(const query of ['dailyMinutes=-5','dailyMinutes=15.0','dailyMinutes=15&dailyMinutes=5','dailyMinutes=0','role=admin']){
  assert.equal(suggestedMinutes('/login',new URLSearchParams(query)),null)
 }
 assert.equal(suggestedMinutes('/home',new URLSearchParams('dailyMinutes=15')),null)
})
test('read material rejects unrelated article questions, missing pins and duplicate exercises',async()=>{
 const ref={contentCode:'book',contentVersionId:5,questionItemId:'17'}
 const question={practiceRef:ref,contentVersionId:5,stemText:'What?',options:[{optionCode:'a',label:'A'},{optionCode:'b',label:'B'}]}
 const reader={read:async path=>({items:path.startsWith('/reading/articles')?
   [{title:'Book',articleId:1,blocks:[{text:'one'}],contentVersionId:5,practiceRef:ref}]:
   [{...question,articleId:1},{...question,articleId:1},{...question,articleId:9,practiceRef:{...ref,questionItemId:'18'}},{...question,practiceRef:null}] }),active:()=>true}
 const data=await getStudyMaterial(reader)
 assert.deepEqual(data.questions.reading.map(x=>x.item),[17])
 assert.deepEqual(data.questions.grammar.map(x=>x.item),[17,18])
 assert.deepEqual(data.questions.word,[])
})
test('a lost receipt is retried with exactly the previous key and response, with no local grade',async()=>{
 let once=true
 const attempts=[]
 const {state,answer}=start()
 const api=transport(async (path,body,key)=>{
  if(path.endsWith('/sessions'))return {data:session}
  attempts.push({path,body,key})
  if(once){once=false;throw new Error('offline')}
  return {data:{attemptId:'receipt',scoreBucket:'ZERO'}}
 })
 await sendStudyAnswer(api,state,q)
 assert.equal(state.phase,'uncertain')
 assert.equal(answer.result,undefined)
 assert.equal(studySummary(state,[q]).answered,0)
 await sendStudyAnswer(api,state,q)
 assert.deepEqual(attempts[1],attempts[0])
 assert.equal(state.phase,'feedback')
 assert.equal(studySummary(state,[q]).correct,0)
})
test('simultaneous submit and duplicate tap after feedback do not add attempts',async()=>{
 const {state}=start()
 let posted=0
 const api=transport(async path=>{if(path.endsWith('/sessions'))return session;posted++;return {attemptId:'a',scoreBucket:'FULL'}})
 await Promise.all([sendStudyAnswer(api,state,q),sendStudyAnswer(api,state,q)])
 await sendStudyAnswer(api,state,q)
 assert.equal(posted,1)
})
test('targeted repeat preserves first-try counts and asks the owner to re-grade',async()=>{
 const {state,answer}=start()
 const modes=[]
 const api=transport(async(path,body)=>{
  if(path.endsWith('/sessions')){modes.push(body.mode);return session}
  return {attemptId:'id'+modes.length,scoreBucket:modes.length===1?'ZERO':'FULL'}
 })
 await sendStudyAnswer(api,state,q)
 resumeQuestion(state,lesson,'grammar',0,true)
 answer.selection='b'
 await sendStudyAnswer(api,state,q)
 assert.deepEqual(modes,['PRACTICE','REVIEW'])
 assert.deepEqual(studySummary(state,[q]),{answered:1,correct:0,learned:1,next:-1})
})
test('a stale pin or other principal never gets an answer or a grade',async()=>{
 for(const active of [true,false]){
  let writes=0
  const {state,answer}=start()
  const api=transport(async()=>{writes++;return {...session,items:[{...session.items[0],itemId:78}]}})
  api.active=()=>active
  await sendStudyAnswer(api,state,q)
  assert.equal(writes,active?1:0)
  assert.equal(answer.result,undefined)
  if(active)assert.equal(answer.error,'closed')
 }
 assert.equal(classifyStudyFailure({status:403}),'denied')
})
test('owner switches clear study data and do not transfer page intents',()=>{
 const s=workspaceFor('one')
 s.large=true
 requestStudyEntry('one','reading')
 assert.equal(consumeStudyEntry('two'),undefined)
 assert.equal(workspaceFor('two').large,false)
 assert.equal(workspaceFor('one').large,false)
 forgetWorkspace()
 assert.deepEqual(readingPrefs({paragraph:2,large:true,translate:true,gloss:'yes'},{blocks:[{},{}]}),{paragraph:0,large:true,translate:true,gloss:false})
})
test('a generic UI write permission cannot substitute for content authorisation or a valid stage',()=>{
 const perms=['admin.content.read','admin.content.write','content:review:first']
 const can=key=>perms.includes(key)
 const row={status:'IN_REVIEW',reviewRecords:0,reviewMode:'DUAL',gaps:[],allowedActions:['REVIEW_L1','EDIT','PUBLISH']}
 assert.ok(canPerform(can,row,'REVIEW_L1'))
 assert.ok(!canPerform(can,{...row,reviewRecords:1},'REVIEW_L1'))
 assert.ok(!canPerform(can,{...row,allowedActions:[]},'REVIEW_L1'))
 assert.ok(!canPerform(can,{...row,status:'DRAFT'},'EDIT'))
 assert.ok(!canPerform(can,row,'PUBLISH'))
})

const {pendingIndex,checkStudyReceipt,restoreReceipts,proofParagraph,responseNote}=await import('../../packages/api-client/src/study-round.ts')
const {publicReportSummary}=await import('../../packages/i18n/src/r5.ts')
const receipt={submissionId:'sub_study-r1',contentCode:q.code,contentVersionId:q.version,itemId:q.item,scoreBucket:'ZERO',attemptId:'one',first:true,optionId:'a'}

test('a reload restores the first and last grades separately, never another revision or actor', async()=>{
 const rows=[{...receipt,contentVersionId:2},{...receipt,submissionId:'sub_study-r2',scoreBucket:'FULL',attemptId:'two',optionId:'b',first:false},receipt]
 const state=freshStudy()
 const io={read:async()=>({items:rows}),active:()=>false}
 await restoreReceipts(io,state,lesson,{})
 assert.deepEqual(state.answers,{})
 io.active=()=>true
 await restoreReceipts(io,state,lesson,{})
 assert.equal(stateFor(state,q).result.attempt,'two')
 assert.equal(stateFor(state,q).first.attempt,'one')
 assert.deepEqual(studySummary(state,[q]),{answered:1,correct:0,learned:1,next:-1})
})

test('the persisted index cannot carry answers or grades and a lost reply resolves without a POST',async()=>{
 const index=pendingIndex({'practice/1/55':'study-r1',option:'a',notes:'secret',other:{score:'FULL'},'bad/4/6':'raw-answer'})
 assert.deepEqual(index,{'practice/1/55':'study-r1'})
 const state=freshStudy()
 const requests=[]
 const io={active:()=>true,read:async url=>{requests.push(url);return {items:[receipt]}},rememberIntent:(k,v)=>{assert.equal(v,null);delete index[k]}}
 await restoreReceipts(io,state,lesson,index)
 const a=stateFor(state,q)
 assert.equal(a.result,undefined)
 assert.equal(a.pending.option,'')
 await checkStudyReceipt(io,state,q)
 assert.deepEqual(requests,['/assessment/study-rounds','/assessment/study-rounds?submissionId=sub_study-r1'])
 assert.equal(a.selection,'a')
 assert.equal(state.phase,'feedback')
 assert.deepEqual(index,{})
})

test('an undelivered operation after reload requires a new choice and keeps the original write key',async()=>{
 const state=freshStudy()
 const writes=[]
 const io={active:()=>true,read:async()=>({items:[]}),write:async(path,data,key)=>{
   writes.push(key);return path.endsWith('sessions')?session:receipt
 }}
 await restoreReceipts(io,state,lesson,{'practice/1/55':'study-r1'})
 await checkStudyReceipt(io,state,q)
 assert.equal(state.phase,'question')
 assert.equal(stateFor(state,q).selection,'')
 await sendStudyAnswer(io,state,q)
 assert.deepEqual(writes,[])
 stateFor(state,q).selection='a'
 await sendStudyAnswer(io,state,q)
 assert.deepEqual(writes,['open-study-r1','answer-study-r1'])
 assert.equal(state.phase,'feedback')
})

test('reading evidence uses the pinned block, never the last viewed paragraph as a substitute',()=>{
 const article={code:q.code,version:q.version,blocks:[{id:'one'},{id:'two'}]}
 assert.equal(proofParagraph(article,{...q,evidenceBlockId:'one'}),0)
 assert.equal(proofParagraph(article,{...q,evidenceBlockId:'two'}),1)
 assert.equal(proofParagraph(article,{...q,evidenceBlockId:'two',version:3}),null)
 assert.equal(proofParagraph(article,q),null)
})

test('option explanations require a grade and the exact item guide',()=>{
 const guided={...q,guide:{sentence:'Example.',explanation:'Rule',reasons:{A:'A reason',B:'B reason'}}}
 assert.equal(responseNote(guided,{}),null)
 assert.equal(responseNote(q,{result:{option:'a',bucket:'ZERO'}}),null)
 assert.equal(responseNote(guided,{result:{option:'a',bucket:'ZERO'}}).reason,'A reason Rule')
 assert.equal(responseNote(guided,{result:{option:'b',bucket:'ZERO'}}).reason,'B reason Rule')
 assert.equal(responseNote(guided,{result:{option:'b',bucket:'FULL'}}).reason,'Rule')
})

test('public reports keep missing values distinct from zero and exclude identifiers and answers',()=>{
 const result=publicReportSummary({periodStart:'2026-12-28',periodEndExclusive:'2027-01-04',copy:'Weekly',suggestion:'Review',reviewItems:0,newItems:null,subject:'private',attempt:'private',activeMillis:60000,durationStatus:'UNKNOWN'},'zh-CN')
 assert.equal(result.range,'2026-12-28 – 2027-01-03')
 assert.equal(result.reviewItems,'0')
 assert.notEqual(result.newItems,'0')
 assert.doesNotMatch(JSON.stringify(result),/private|分钟/)
 assert.deepEqual(Object.keys(result),['range','copy','newItems','reviewItems','duration','suggestion'])
})

test('a parallel exercise gets its own versioned explanation, never its parent’s sentence',async()=>{
 const ref={contentCode:'core',contentVersionId:1,questionItemId:'55'}
 const item={practiceRef:ref,contentVersionId:1,stemText:'First?',options:[{optionCode:'a',label:'A'},{optionCode:'b',label:'B'}]}
 const companion=(id,code,stem,sentence)=>({articleId:id,contentVersionId:id,practiceRef:{contentCode:code,contentVersionId:id},blocks:[{text:sentence,translation:'rule'},{text:stem,translation:'hint'},{text:'A',translation:'why'}]})
 const articles=[companion(2,'coach.1.55','First?','One.'),companion(3,'coach.2.56','Second?','Two.')]
 const sibling={...item,articleId:2,contentVersionId:2,stemText:'Second?',practiceRef:{contentCode:'coach.1.55',contentVersionId:2,questionItemId:'56'}}
 const reader={active:()=>true,read:async path=>({items:path.startsWith('/reading/articles')?articles:path.startsWith('/grammar')?[item]:[sibling]})}
 const data=await getStudyMaterial(reader)
 assert.equal(data.questions.grammar[0].guide.variant.guide.sentence,'Two.')
 articles[1].blocks[1].text='Not the same exercise'
 assert.equal((await getStudyMaterial(reader)).questions.grammar[0].guide.variant.guide,undefined)
 assert.equal((await getStudyMaterial(reader)).reading,undefined)
})

test('an archived publication only offers an authorised emergency withdrawal',()=>{
 const row={status:'ARCHIVED',catalogState:'UNPUBLISHED',allowedActions:['FORCE_OFFLINE']}
 assert.equal(canPerform(()=>true,row,'FORCE_OFFLINE'),true)
 assert.equal(canPerform(()=>true,row,'UNPUBLISH'),false)
 assert.equal(canPerform(key=>key!=='content:publish',row,'FORCE_OFFLINE'),false)
 assert.equal(canPerform(()=>true,{...row,allowedActions:[]},'FORCE_OFFLINE'),false)
})

test('the review day turns over at Shanghai midnight regardless of the browser timezone', async () => {
  const {untilLearningMidnight} = await import('../../packages/api-client/src/learning-day.ts')
  assert.equal(untilLearningMidnight(Date.parse('2026-12-12T15:59:59.999Z')), 1)
  assert.equal(untilLearningMidnight(Date.parse('2026-12-12T16:00:00.000Z')), 86400000)
  assert.equal(untilLearningMidnight(Date.parse('2026-12-12T19:00:00.000Z')), 75600000)
})
