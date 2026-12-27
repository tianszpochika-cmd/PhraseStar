// L54. Dedicated SRS pair only. No source topic/group scan and no offset reset.
// Run --day0, --day1, optionally --approved-replay, --complete-day1, --day4, --readback.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync, lstatSync, readFileSync, writeFileSync, renameSync, mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runDirectory,readRun,digest} from './local-curriculum-fixtures.mjs'
import {safeDirectory,checkDocker,containers,docker,run} from './windows/local.mjs'
import {localClient} from './local-learner.mjs'
import {practiceUnits,workbookPracticeUnits} from '../content/local-practice-units.mjs'
import {workbooks} from '../content/practice-workbooks.mjs'
import {observeSrs} from './local-srs-browser.mjs'

const [id,mode,...extra]=process.argv.slice(2)
assert(!extra.length && ['--day0','--day1','--approved-replay','--complete-day1','--day4','--readback'].includes(mode))
const folder=runDirectory(id), pair=readRun(id)
safeDirectory(folder)
const read=name=>{
  const path=join(folder,name)
  const f=lstatSync(path)
  assert(f.isFile() && !f.isSymbolicLink() && f.nlink===1 && f.size<3000)
  return readFileSync(path,'utf8').trim()
}
const save=(name,value)=>writeFileSync(join(folder,name),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600})
const nonce=read('transport.txt')
assert.match(nonce,/^[a-f0-9]{16}$/)
assert.equal(read('repair-only.txt'),'D0,D1,D7')
assert.equal(read('srs-real-control.txt'),digest(['srs-control-v1',nonce,...pair.map(p=>p.owner)].join('|')))
assert.deepEqual(pair.map(a=>a.dailyQuotaMinutes),[5,15])
let day=Number(read('day.txt'))
assert([0,1,4].includes(day))
const date=now=>new Date(now+8*3600000).toISOString().slice(0,10)
const today=date(Date.now())
const audit={mode,day,localDate:today,screens:mkdtempSync(join(tmpdir(),'srs-verified-')),api:[],browser:[],db:[]}
const originalFetch=globalThis.fetch
globalThis.fetch=async(...args)=>{
  const response=await originalFetch(...args)
  if(response.status===401 || response.status>=500) {
    const trace=response.headers.get('x-trace-id'),request=response.headers.get('x-request-id')
    audit.api.push({status:response.status,stage,trace:/^[a-f0-9]{32}$/.test(trace)?trace:undefined,
      request:request && /^[a-zA-Z0-9_.-]{8,80}$/.test(request)?request:undefined})
  }
  return response
}
const known=name=>existsSync(join(folder,name))
const manifest='srs-start-v1.json'
const completed='srs-day0-end.json'
const endDay1='srs-day1-end.json'
const base=known(manifest)?JSON.parse(read(manifest)).date:today
const studyDate=days=>date(Date.parse(base)+days*86400000)
const consent='/notifications/local-review/consent'
const refresh='/notifications/local-review/refresh'
const inbox='/notifications/messages'
const queue='/learning/today'
const questions=new Map([...practiceUnits(),...workbookPracticeUnits(workbooks())].flatMap(u=>
  u.content.gradableQuestions.map(q=>[String(q.itemId),q])))
checkDocker()
const {mysql,kafka}=containers(['mysql','kafka'])
assert(mysql?.healthy&&kafka?.healthy)
const sql=(schema,text)=>docker('exec',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --raw "$1" -e "$2"','--',schema,text)
const where=a=>"run_id='"+nonce+"' AND tenant_id='platform' AND SHA2(principal_id,256)='"+a.owner+"'"
let stage='setup',actor
function move(target) {
  if(target===day) return
  assert(base===today && (day===0 && target===1 && known(completed) || day===1 && target===4 && known(endDay1)))
  assert.equal(Number(read('day.txt')),day)
  const temp='srs-offset-'+randomUUID()
  save(temp,target)
  renameSync(join(folder,temp),join(folder,'day.txt'))
  day=target
  audit.day=target
}
function evidence(account) {
  const summary=sql('learning_service',
    "SELECT COUNT(*),COUNT(DISTINCT queue_item_id),COALESCE(SUM(status='PUBLISHED'),0),"+
    "COALESCE(SUM(LOCATE(principal_id,CAST(event_json AS CHAR))>0),0) FROM learning_local_review_outbox WHERE "+where(account))
    .trim().split('\t').map(Number)
  const states=sql('notification_service',"SELECT decision FROM notification_local_review_delivery WHERE "+
    where(account)+" ORDER BY event_id").trim().split(/\s+/).filter(Boolean).sort()
  const cursor=Number(sql('notification_service',"SELECT COALESCE(MAX(next_offset),0) FROM notification_local_review_refresh WHERE "+where(account)))
  assert.deepEqual(summary,[summary[0],summary[0],summary[0],0])
  audit.db.push({minutes:account.dailyQuotaMinutes,outbox:summary[0],decisions:states,cursor})
  return {outbox:summary[0],states,cursor}
}
function expect(account,states) {
  const view=evidence(account)
  assert.equal(view.outbox,states.length)
  assert.deepEqual(view.states,states.toSorted())
  return view
}
async function signed(account,work) {
  actor=account.dailyQuotaMinutes
  const client=localClient()
  try {
    await client.start(account.name)
    assert.equal(digest((await client.call('GET','/iam/principal/me')).principalId),account.owner)
    await work(client)
  }finally { await client.finish() }
}
async function settings(client,version,include) {
  const c=await client.call('GET',consent)
  assert(c.available && c.srsAvailable && c.granted && c.version===version && c.includeSrs===include)
}
async function request(client,version,count) {
  const key=randomUUID()
  const perform=()=>client.call('POST',refresh,{expectedConsentVersion:version},[200],key)
  const a=await perform(),b=await perform()
  assert.equal(a.count,count)
  assert.equal(a.status,count?'READY':'NO_DUE')
  assert(!a.replayed && b.replayed && a.status===b.status && a.count===b.count)
}
async function messages(client,n) {
  const rows=(await client.call('GET',inbox)).filter(m=>m.messageId.startsWith('lr-'))
  assert.equal(rows.length,n)
  assert(rows.every(m=>/^lr-srs-[a-f0-9-]{36}$/.test(m.messageId)))
  return rows[0]
}
async function assigned(client,offset) {
  const current=await client.call('GET',queue)
  const localDate=date(Date.parse(current.generatedAt))
  if(mode!=='--readback') assert.equal(localDate,studyDate(offset))
  const due=current.items.filter(t=>t.arrangement==='DUE' && t.taskType==='VOCABULARY_REVIEW' && t.practiceTaskId)
  audit.api.push({minutes:actor,localDate,due:due.length,openingDebt:current.dailyBudget?.debtMinutes})
  return due
}
async function answer(client,item) {
  assert.match(item.practiceTaskId,/^ltask_due_[1-9]\d+$/)
  const open='/learning/practice/today/'+item.practiceTaskId+'/open'
  const {question,sessionId,completion,assessed,stateVersion}=await client.call('POST',open,{})
  const original=questions.get(String(question.itemId))
  assert(original && original.stem===question.stem && String(question.itemId)===String(item.itemId))
  const ref=completion.completionFactRef
  if(!assessed) {
    const score=await client.call('POST','/assessment/sessions/'+sessionId+'/attempts',{
      submissionId:'sub_'+ref,expectedStateVersion:stateVersion,
      items:[{itemId:question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[original.answerRule.correctOption]}}],
    },[200,201],'answer-'+ref)
    assert.equal(score.scoreBucket,'FULL')
  }
  const close=()=>client.call('POST','/learning/tasks/'+item.practiceTaskId+'/complete',completion,[200],'settle-'+ref)
  const receipt=await close(),again=await close()
  assert(again.replayed && receipt.completedAt===again.completedAt)
  assert.equal(receipt.status,'COMPLETED')
}
async function setup(account,control) {
  stage='placement'
  const first=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',account.name,String(account.dailyQuotaMinutes)],{timeout:180000}))
  assert(first.result==='PASS' && first.reviewed===10)
  await signed(account,async client=>{
    stage='preference'
    const preferences=await client.call('GET','/notifications/preferences')
    if(!preferences.some(p=>p.category==='REVIEW' && p.channel==='IN_APP')) {
      await client.call('PUT','/notifications/preferences/REVIEW/IN_APP',{
        category:'REVIEW',enabled:true,locale:'zh-CN',consentVersion:1,expectedVersion:0,frequencyPolicy:'IMMEDIATE',
        dndWindow:{startLocalTime:'00:00',endLocalTime:'00:00'}},[200,201])
    }
    stage='explicit consent'
    const initial=await client.call('GET',consent)
    assert(initial.available && initial.srsAvailable)
    if(initial.version===0) {
      audit.browser.push(await observeSrs(account,{app:'web',action:control?'both':'base',version:0,visible:false,read:false,folder:audit.screens}))
    }
    await settings(client,1,control)
    stage='first vocabulary'
    for(const item of await assigned(client,0)) await answer(client,item)
    const facts=Number(sql('learning_service',"SELECT COUNT(*) FROM b25_learning_srs_state WHERE tenant_id='platform' "
      +"AND SHA2(principal_id,256)='"+account.owner+"' AND review_count=1 AND verified_algorithm_version='SM2_Q03_V1'"))
    assert(facts>0)
    audit.api.push({minutes:actor,settled:facts})
    stage='before due date'
    await request(client,1,0)
    await messages(client,0)
    expect(account,[])
  })
}

async function observe(account,app,action,version,visible,read=false,messageId) {
  stage='browser '+app+' '+action
  const result=await observeSrs(account,{app,action,version,visible,read,messageId,folder:audit.screens})
  audit.browser.push(result)
}
async function dayOne(account) {
  move(1)
  await signed(account,async client=>{
    stage='scope before opt-in'
    const due=await assigned(client,1)
    const planned=due.filter(t=>t.budgetLane==='REVIEW_REPAIR')
    assert(planned.length>=1 && planned.every(t=>t.stage!=='NEW'))
    const initial=await client.call('GET',consent)
    if(initial.version===1) {
      await settings(client,1,false)
      await request(client,1,0)
      await messages(client,0)
      expect(account,[])
      await observe(account,'web','grant',1,true)
    }
    stage='idempotent delivery'
    await settings(client,2,true)
    await request(client,2,1)
    const message=await messages(client,1)
    expect(account,['APPLIED'])
    if(!message.read) await observe(account,'h5','read',2,true,true,message.messageId)
    assert((await messages(client,1)).read)
    await observe(account,'web','navigate',2,true,true)
  })
}
async function replay(account) {
  // A distinct, operator-approved duplication check for this disposable run.
  assert.equal(id,'eb0cf7b18a1e')
  assert.equal(nonce,'970e6bbc9c5b2fb2')
  assert.equal(day,1)
  stage='approved duplicate'
  const current=expect(account,['APPLIED'])
  assert.equal(current.cursor,1)
  const topic='local.phrasestar.reminders.'+nonce+'.1'
  const value=sql('learning_service',
    "SELECT CAST(event_json AS CHAR) FROM learning_local_review_outbox WHERE "+where(account)+
    " AND status='PUBLISHED' AND LOCATE(principal_id,CAST(event_json AS CHAR))=0").trim()
  assert(value.length<2048 && !/[\r\n\t]|password|identifier|Bearer |answerRule|stem|refreshToken|accessToken/i.test(value))
  const record=JSON.parse(value)
  assert(record.eventName==='learning.review.due.v1' && record.payload.verificationStage==='SRS'
    && record.aggregateId===record.payload.queueItemId && /^rq_[a-f0-9]{32}$/.test(record.aggregateId))
  assert.deepEqual(Object.keys(record.payload).sort(),
    ['dueAt','principalId','queueItemId','queueVersion','sourceDigest','tenantId','verificationStage'])
  await signed(account,async client=>{
    const initial=await messages(client,1)
    assert(initial.read && initial.messageId==='lr-srs-'+record.eventId)
    run('docker',['exec','-i',kafka.id,'/opt/kafka/bin/kafka-console-producer.sh','--bootstrap-server',
      '127.0.0.1:19092','--topic',topic,'--property','parse.key=true'],
      {input:record.aggregateId+'\t'+value+'\n',timeout:30000})
    await request(client,2,1)
    assert.equal(expect(account,['APPLIED']).cursor,2)
    const after=await messages(client,1)
    assert(after.read && after.messageId===initial.messageId)
  })
}
async function finishDue(account) {
  assert.equal(day,1)
  await signed(account,async client=>{
    stage='complete issued reviews'
    await settings(client,2,true)
    const tasks=(await assigned(client,day)).filter(t=>t.budgetLane==='REVIEW_REPAIR')
    for(const [i,task] of tasks.entries()) {
      await answer(client,task)
      const remaining=tasks.length-i-1
      const next=(await assigned(client,day)).filter(t=>t.budgetLane==='REVIEW_REPAIR')
      assert.equal(next.length,remaining)
      const row=await messages(client,Number(remaining>0))
      if(remaining>0) assert(row.read)
    }
    await request(client,2,0)
    await messages(client,0)
    expect(account,['STALE'])
    await observe(account,'h5','finished',2,false)
    await observe(account,'web','finished',2,false)
    if(!known(endDay1))save(endDay1,{done:tasks.length})
  })
}
async function revoke(account) {
  if(day===1) {
    assert(known(endDay1))
    stage='automatic review on visible Today page'
    const timer=await observeSrs(account,{app:'web',action:'timer',version:2,visible:true,read:false,
      folder:audit.screens,advance:()=>move(4)})
    audit.browser.push(timer)
    expect(account,['APPLIED','STALE'])
    save('srs-auto-evidence.json',timer)
  }
  assert.equal(day,4)
  assert(known('srs-auto-evidence.json'))
  await signed(account,async client=>{
    stage='new SRS occurrence'
    const tasks=(await assigned(client,day)).filter(t=>t.budgetLane==='REVIEW_REPAIR')
    assert(tasks.length>=1)
    const initial=await client.call('GET',consent)
    if(initial.version===2) {
      await observe(account,'web','next',2,true)
      assert(!(await messages(client,1)).read)
      expect(account,['STALE','APPLIED'])
      await observe(account,'h5','revoke',2,false)
    }
    stage='revoked only vocabulary'
    await settings(client,3,false)
    await request(client,3,0)
    await messages(client,0)
    expect(account,['STALE','DECLINED'])
    await observe(account,'h5','revoked',3,false)
    await observe(account,'web','revoked',3,false)
  })
}
async function control(account) {
  stage='natural clock control'
  await signed(account,async client=>{
    await settings(client,1,true)
    const daily=await client.call('GET',queue)
    const dateHere=date(Date.parse(daily.generatedAt))
    assert.equal(dateHere,today)
    const due=daily.items.filter(t=>t.arrangement==='DUE' && t.budgetLane==='REVIEW_REPAIR')
    audit.api.push({minutes:5,dateHere,base,real:true,assigned:due.length})
    if(base===today) {
      assert.equal(due.length,0)
      await messages(client,0)
      expect(account,[])
    }
  })
}
async function main() {
  const [ordinary,simulated]=pair
  if(mode==='--day0') {
    assert(day===0 && today===base)
    if(!known(manifest)) {
      expect(ordinary,[])
      expect(simulated,[])
      save(manifest,{date:today})
    }
    await setup(ordinary,true)
    await setup(simulated,false)
    if(!known(completed))save(completed,{day})
    return
  }
  assert(known(manifest) && known(completed))
  if(mode==='--day1') await dayOne(simulated)
  if(mode==='--approved-replay') await replay(simulated)
  if(mode==='--complete-day1') await finishDue(simulated)
  if(mode==='--day4') await revoke(simulated)
  if(mode==='--readback') {
    stage='restart'
    assert.equal(day,4)
    await signed(simulated,async client=>{
      await settings(client,3,false)
      await messages(client,0)
      expect(simulated,['STALE','DECLINED'])
      assert(!client.calls.some(c=>c.method!=='GET' && !c.route.startsWith('/auth/')))
    })
  }
  await control(ordinary)
}
try {
  await main()
  audit.result='PASS'
} catch(error) {
  audit.result='FAIL'
  audit.error={stage,minutes:actor,name:error.name,ui:error.ui,line:error.stack?.match(/local-srs-lifecycle[.]mjs:(\d+)/)?.[1],
    status:error.message.match(/HTTP (\d{3})$/)?.[1]}
  if(typeof error.actual==='number' && typeof error.expected==='number') {
    audit.error.actual=error.actual
    audit.error.expected=error.expected
  }
  process.exitCode=1
} finally {
  const file='srs-'+mode.slice(2)+'-'+Date.now()+'.json'
  save(file,audit)
  console.log(JSON.stringify({...audit,file}))
}
