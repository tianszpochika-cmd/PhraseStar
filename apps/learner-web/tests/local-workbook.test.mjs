import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import '../../../scripts/dev/register-typescript.mjs'
const {workbookUnits,workbookDetail,workbookRequest,workbookSession,workbookSubmission,bindWorkbooks}=
  await import('../../../packages/domain/src/local-workbook.ts')
const {parsePracticeReview}=await import('../../../packages/api-client/src/verified-practice.ts')

const card=(level='A1',n=1)=>({contentCode:'lab.practice.workbook.'+level.toLowerCase()+'.'+n,contentType:'COURSE_UNIT',
  targetLevel:level,title:'A trip',summary:'Practice',contentLocale:'en-US',availability:'PUBLISHED',contentVersionId:78})
const row=card(),unit=workbookUnits({items:[row]})[0]
const detail=count=>({data:{version:7,workbook:{lesson:{content:{...row,items:Array.from({length:count},(_,i)=>({displayOrder:i+1,
  itemCode:row.contentCode+'.skill.'+(i+1),displayText:'Topic',itemType:i<3?'GRAMMAR':'QUESTION'})).reverse()},
  learnerAccess:{available:true}},primaryQuestions:Array.from({length:count},(_,i)=>({itemCode:row.contentCode+'.skill.'+(i+1),
    questionItemId:String((i+1)*12)}))}}})
const active=()=>({data:{pin:{pinStatus:'PINNED',contentCode:unit.code,contentVersionId:78},
  sessionId:'asess_'+'1'.repeat(32),mode:'PRACTICE',status:'IN_PROGRESS',stateVersion:1,attemptCount:0,
  items:[12].map((id,i)=>({itemId:id,itemType:i<3?'GRAMMAR':'READING',stem:'Example '+i,
    options:[{optionId:'a',label:'one'},{optionId:'b',label:'two'}]}))}})
const primary=workbookDetail(detail(4),unit,7)
test('the learner catalog remains ordered even when a unit is withdrawn',()=>{
  const items=[card('C1',2),card('A1',10),card('A1',2),{...row,contentCode:'lab.practice.original'}]
  assert.deepEqual(workbookUnits({items}).map(i=>[i.level,i.order]),[['A1',2],['A1',10],['C1',2]])
  for(const candidate of [{...row,targetLevel:'A2'},{...row,availability:'DRAFT'},row]) {
    assert.throws(()=>workbookUnits({items:[row,candidate]}))
  }
})
test('only exact four or five primary bindings reach Assessment in published order',()=>{
  assert.deepEqual(workbookRequest(primary,0),{contentCode:unit.code,contentVersionId:78,mode:'PRACTICE',itemIds:[12]})
  const long=workbookDetail(detail(5),unit,7)
  assert.deepEqual(long.primary.map((_,i)=>workbookRequest(long,i).itemIds),[[12],[24],[36],[48],[60]])
  assert.throws(()=>workbookRequest(primary,4))
  assert.throws(()=>workbookDetail(detail(5),unit,8))
  for(const change of [
    d=>delete d.primaryQuestions,d=>d.primaryQuestions.pop(),d=>d.primaryQuestions.push(d.primaryQuestions[0]),
    d=>d.primaryQuestions[0].questionItemId='24',d=>d.primaryQuestions[0].itemCode='unrelated',
    d=>d.primaryQuestions[0].questionItemId='012',d=>d.primaryQuestions[0].questionItemId='1234567890123456',
    d=>d.primaryQuestions[0].answerRule={},d=>d.lesson.content.contentVersionId++,d=>d.lesson.learnerAccess.available=false,
    d=>d.lesson.content.items[0].displayOrder=1,d=>d.lesson.content.items[1].itemType='VOCABULARY',
  ]){const raw=detail(4);change(raw.data.workbook);assert.throws(()=>workbookDetail(raw,unit,7))}
  for(const length of [0,1,3,6,12,15]) assert.throws(()=>workbookDetail(detail(length),unit,7))
})
test('the learner sees neither a substituted edition, another item, nor an answer rule',async()=>{
  for(const change of [
    s=>s.pin.pinStatus='SUBSTITUTED',s=>s.pin.contentVersionId++,s=>s.items.push(s.items[0]),s=>s.items[0].itemId++,
    s=>s.items[0].answerRule={},s=>s.items[0].options[0].correct=true,s=>s.attemptCount++,
  ]){const input=active();change(input.data);assert.throws(()=>workbookSession(input,primary,0))}
  const round=workbookSession(active(),primary,0)
  await assert.rejects(workbookSubmission(round))
  round.selected=1
  const hash=raw=>createHash('sha256').update(raw,'utf8').digest('hex')
  const responseDigest=hash('{"itemId":12,"sequence":0,"responseType":"CHOICE","selectedOptionIds":["b"]}')
  const wire='[{"itemId":12,"sequence":0,"responseType":"CHOICE","selectedOptionIds":["b"],"responseDigest":"'+responseDigest+'"}]'
  const body=await workbookSubmission(round)
  assert.deepEqual(body,{expectedStateVersion:1,submissionId:'sub_'+round.session,submissionDigest:hash(wire),items:JSON.parse(wire)})
  assert.deepEqual(await workbookSubmission(round),body)
  round.selected=0
  const changed=await workbookSubmission(round)
  assert.notEqual(changed.items[0].responseDigest,responseDigest)
  assert.notEqual(changed.submissionDigest,body.submissionDigest)
  round.report='rpt_'+'a'.repeat(32)
  await assert.rejects(workbookSubmission(round))
})
test('refresh rechecks current permission, restores the same session and reads completed feedback once',async()=>{
  let hint=null,blocked=false,submitted=false,reviewStatus='missing'
  const writes=[],server=active().data,reportId='rpt_'+'a'.repeat(32)
  const actor=()=>{
    const view={units:[],level:'A1',page:0,busy:false}
    const transport={
      catalog:async()=>({items:[row]}),newKey:()=> 'test',active:()=>true,
      remember:h=>{hint=h},recall:()=>hint,parseReview:parsePracticeReview,
      read:async path=>{
        if(path==='/content/learner/curriculum/outline')return {data:{version:7}}
        if(path==='/content/learner/curriculum/outline?version=7&contentCode='+unit.code){if(blocked)throw {status:403};return detail(4)}
        if(path==='/assessment/sessions/'+server.sessionId)return {data:server}
        assert.equal(path,'/assessment/reports/'+reportId+'?include=review')
        assert.ok(submitted)
        if(reviewStatus==='missing')return {data:{reportId,review:{status:'UNAVAILABLE'}}}
        if(reviewStatus==='denied')throw {status:403}
        return {data:{reportId,review:{status:'READY',items:server.items.map(i=>({...i,
          selectedOptionId:'a',answerOptionId:'b',outcome:'ZERO',explanation:{'en-US':'note'}}))}}}
      },
      write:async(path,data,key)=>{
        writes.push({path,data,key})
        if(path==='/assessment/sessions')return {data:server}
        assert.equal(path,'/assessment/sessions/'+server.sessionId+'/attempts')
        submitted=true
        Object.assign(server,{attemptCount:1,reportId,status:'ASSESSED'})
        throw new Error('lost receipt')
      }
    }
    return {view, ...bindWorkbooks(view,transport)}
  }
  let ui=actor()
  await ui.load()
  await ui.open(unit)
  ui.select(0)
  ui.page(1)
  assert.doesNotMatch(hint,/Example|answerOptionId|stem|token/)
  ui.dispose()
  ui=actor()
  await ui.load()
  assert.equal(ui.view.page,0)
  assert.equal(ui.view.round.questions[0].selected,-1)
  assert.equal(ui.view.round.questions[0].review,undefined)
  ui.select(0)
  await Promise.all([ui.submit(),ui.submit()])
  assert.equal(ui.view.error,'unavailable')
  await ui.load()
  assert.equal(ui.view.round.questions.length,1)
  assert.equal(ui.view.round.questions[0].report,reportId)
  assert.equal(ui.view.round.questions[0].review,undefined)
  await ui.submit()
  assert.equal(writes.length,2)
  reviewStatus='ready'
  await ui.retryReview()
  assert.equal(ui.view.round.questions[0].review.answer,'two')
  assert.equal(writes.length,2)
  reviewStatus='denied'
  await ui.load()
  assert.equal(ui.view.error,'denied')
  assert.equal(ui.view.round,undefined)
  assert.equal(ui.view.hasBookmark,true)
  assert.deepEqual(JSON.parse(hint),[server.sessionId])
  reviewStatus='ready'
  await ui.load()
  assert.equal(ui.view.round.questions[0].review.answer,'two')
  blocked=true
  await ui.load()
  assert.equal(ui.view.error,'denied')
  assert.equal(ui.view.round,undefined)
  assert.deepEqual(JSON.parse(hint),[server.sessionId])
  await ui.back()
  assert.equal(hint,null)
  assert.equal(writes.length,2)
})

test('each new item needs current authorization and revocation removes an open question',async()=>{
  let denied=false, writes=0, marker
  const view={units:[],level:'A1',page:0,busy:false}
  const transport={
    catalog:async()=>({items:[row]}),newKey:()=> 'test',active:()=>true,parseReview:parsePracticeReview,
    remember:h=>{marker=h},recall:()=>marker,
    read:async path=>{
      if(path==='/content/learner/curriculum/outline')return {data:{version:7}}
      if(denied)throw {status:410}
      return detail(4)
    },
    write:async(path,data)=>{
      writes++
      assert.equal(path,'/assessment/sessions')
      assert.deepEqual(data.itemIds,[12])
      return active()
    }
  }
  const ui=bindWorkbooks(view,transport)
  await ui.load()
  await ui.open(unit)
  const first=view.round.questions[0]
  assert.deepEqual(JSON.parse(marker),[first.session])
  ui.select(1)
  await ui.revalidate()
  assert.equal(first.selected,1)
  denied=true
  await ui.submit()
  assert.equal(writes,1)
  assert.equal(view.error,'withdrawn')
  assert.deepEqual(JSON.parse(marker),[first.session])
  assert.equal(view.round,undefined)
  await ui.back()
  assert.equal(marker,null)
})

test('a changed identity invalidates a late response before a session can open',async()=>{
  let active=true,writes=0
  const view={units:[],level:'A1',page:0,busy:false}
  const ui=bindWorkbooks(view,{
    catalog:async()=>({items:[row]}),newKey:()=> 'test',active:()=>active,parseReview:parsePracticeReview,
    remember:()=>assert.fail('no writes'),recall:()=>null,
    read:async path=>{
      if(path==='/content/learner/curriculum/outline')return {data:{version:7}}
      active=false
      return detail(4)
    },
    write:async()=>{writes++}
  })
  await ui.load()
  await ui.open(unit)
  assert.equal(writes,0)
  assert.equal(view.round,undefined)
})

test('unified courses offer a live run on explicit selection only, and clearing references never resubmits',async()=>{
  let marker=null
  const calls=[]
  const a=active().data
  const view={units:[],level:'A1',page:0,busy:false}
  const io={
    catalog:async()=>({items:[row]}),order:items=>items,newKey:()=> 'test',active:()=>true,
    remember:h=>{marker=h},recall:()=>marker,parseReview:parsePracticeReview,
    read:async path=>{
      calls.push(path)
      if(path==='/content/learner/curriculum/outline')return {data:{version:7,program:{}}}
      if(path.startsWith('/content/learner/curriculum/outline?'))return detail(4)
      if(path.startsWith('/assessment/study-rounds/workbook-resume?'))return {data:{
        contentCode:unit.code,contentVersionId:78,sessions:[a.sessionId]}}
      if(path==='/assessment/sessions/'+a.sessionId)return {data:a}
      assert.fail('unexpected read')
    },
    write:async (path,body,key)=>{
      calls.push('write:'+path)
      assert.equal(body.clientSessionRef,'workbook-ordered')
      assert.deepEqual(body.itemIds,[12])
      return {data:{...a,sessionId:'asess_'+'2'.repeat(32)}}
    }
  }
  const ui=bindWorkbooks(view,io)
  await ui.load()
  assert.equal(view.offer,undefined)
  await ui.open(unit)
  assert.equal(view.round,undefined)
  assert.equal(view.offer.sessions.length,1)
  await ui.chooseRun(true)
  assert.equal(view.round.questions[0].session,a.sessionId)
  assert.deepEqual(JSON.parse(marker),[a.sessionId])
  await ui.back()
  await ui.load()
  assert.equal(view.offer,undefined)
  assert.equal(view.round,undefined)
  assert.equal(marker,null)
  assert(!calls.some(path=>path.startsWith('write:')))
  await ui.open(unit)
  await ui.chooseRun(false)
  assert.notEqual(view.round.questions[0].session,a.sessionId)
  assert.equal(calls.filter(path=>path.startsWith('write:')).length,1)
})
