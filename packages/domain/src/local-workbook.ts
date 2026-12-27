import type { B10CreateAssessmentSessionRequest, B10SubmitAttemptRequest, LocalWorkbookResume } from '../../contracts/generated/openapi'
import type { PracticeReview } from '../../api-client/src/verified-practice'
import type { StudyTransport } from '../../api-client/src/study-round'

export const workbookLevels = ['A1','A2','B1','B2','C1','C2'] as const
export type WorkbookLevel = typeof workbookLevels[number]
export type WorkbookUnit = {
  code: string
  version: number
  order: number
  level: WorkbookLevel
  title: string
  goal: string
}
type Row = Record<string,unknown>
function row(input:unknown):Row {
  check(input && typeof input==='object' && !Array.isArray(input))
  return input as Row
}
function check(condition:unknown):asserts condition {
  if (!condition) throw new Error('WORKBOOK_INVALID')
}
function positive(value:unknown) {
  const n=typeof value==='string' && /^[1-9]\d{0,14}$/.test(value) ? Number(value):value
  check(typeof n==='number' && Number.isSafeInteger(n) && n>0)
  return n
}
function text(value:unknown) {
  check(typeof value==='string' && value.trim() && value.length<=5000)
  return value
}
const prefix='lab.practice.workbook.'
const unitCode=/^lab\.practice\.workbook\.([abc][12])\.([1-9]\d?)$/

// Inputs are decoded B9 cards. Gaps are allowed when a lesson is withdrawn.
// Do not renumber the remaining courses or silently borrow a missing course.
export function workbookUnits(catalog:unknown):WorkbookUnit[] {
  const source=row(catalog)
  const items=row(source.data ?? source).items
  check(Array.isArray(items))
  const seen=new Set<string>()
  const units:WorkbookUnit[]=[]
  for(const raw of items) {
    const card=row(raw)
    const code=text(card.contentCode)
    if(!code.startsWith(prefix)) continue
    const match=unitCode.exec(code)
    check(match && !seen.has(code) && card.contentType==='COURSE_UNIT' && card.availability==='PUBLISHED'
      && card.contentLocale==='en-US' && card.targetLevel===match[1].toUpperCase())
    const level=workbookLevels.find(value=>value===card.targetLevel)
    check(level)
    seen.add(code)
    units.push({code,version:positive(card.contentVersionId),order:Number(match[2]),level,
      title:text(card.title),goal:text(card.summary)})
  }
  return units.sort((a,b)=>workbookLevels.indexOf(a.level)-workbookLevels.indexOf(b.level)||a.order-b.order)
}

type PublishedUnit = {
  unit: WorkbookUnit
  primary: [number,...number[]]
  topic: string
}
type Choice = { id:string, label:string }
type Question = {
  id:number
  type:'GRAMMAR'|'READING'
  stem:string
  choices:Choice[]
  session:string
  revision:number
  selected:number
  report?:string
  review?:PracticeReview
}
type Round = PublishedUnit & {questions:Question[]}
type Failure = 'denied'|'withdrawn'|'changed'|'unavailable'|'unsupported'
export type WorkbookState = {
  units:WorkbookUnit[]
  level: WorkbookLevel
  busy:boolean
  page:number
  error?:Failure
  hasBookmark?:boolean
  offer?:{unit:WorkbookUnit;sessions:string[]}
  round?:Round
}
export type WorkbookIO = StudyTransport & {
  catalog:()=>Promise<unknown>
  order?:(units:WorkbookUnit[],raw:unknown)=>WorkbookUnit[]
  parseReview:(raw:unknown,id:string)=>PracticeReview|null
  remember:(marker:string|null)=>void
  recall:()=>string|null
}

export function workbookDetail(raw:unknown,unit:WorkbookUnit,version:number):PublishedUnit {
  const data=row(row(raw).data)
  if(data.version!==version) throw {status:409}
  if(!data.workbook) throw {status:422}
  const workbook=row(data.workbook)
  const lesson=row(workbook.lesson)
  const content=row(lesson.content)
  if(row(lesson.learnerAccess).available!==true || content.availability!=='PUBLISHED') throw {status:410}
  if(content.contentCode!==unit.code || positive(content.contentVersionId)!==unit.version ||
      content.contentType!=='COURSE_UNIT' || content.contentLocale!=='en-US' || content.targetLevel!==unit.level) {
    throw {status:409}
  }
  const bindings=workbook.primaryQuestions
  if(!Array.isArray(bindings)) throw {status:422}
  const items=content.items
  check(Array.isArray(items) && [4,5].includes(items.length) && items.length===bindings.length)
  const map=new Map<string,number>()
  for(const entry of bindings) {
    const ref=row(entry)
    check(Object.keys(ref).length===2 && typeof ref.questionItemId==='string' &&
      /^[1-9]\d{0,14}$/.test(ref.questionItemId))
    map.set(text(ref.itemCode),positive(ref.questionItemId))
  }
  check(map.size===items.length && new Set(map.values()).size===map.size)
  const ordered=items.map(row).sort((a,b)=>positive(a.displayOrder)-positive(b.displayOrder))
  const ids=ordered.map((item,index)=>{
    check(item.displayOrder===index+1 && item.itemCode===unit.code+'.skill.'+(index+1) &&
      item.itemType===(index<3?'GRAMMAR':'QUESTION'))
    const id=map.get(item.itemCode)
    check(id)
    return id
  })
  return {unit, primary:[ids[0],...ids.slice(1)], topic:text(ordered[0].displayText)}
}

export function workbookRequest(detail:PublishedUnit,index:number):B10CreateAssessmentSessionRequest {
  const id=detail.primary[index]
  check(id)
  return {contentCode:detail.unit.code,contentVersionId:detail.unit.version,mode:'PRACTICE',itemIds:[id]}
}

// One pinned item per session, matching StudyDesk and MistakeAdmission.
// A multi-item PARTIAL result would lose the wrong-answer admission.
export function workbookSession(raw:unknown,detail:PublishedUnit,index:number):Question {
  const reply=row(row(raw).data)
  const pin=row(reply.pin)
  const session=text(reply.sessionId)
  check(/^asess_[a-f0-9]{32}$/.test(session) && reply.mode==='PRACTICE' && !reply.contentOffline
    && pin.pinStatus==='PINNED' && pin.contentCode===detail.unit.code && positive(pin.contentVersionId)===detail.unit.version)
  check(reply.status==='IN_PROGRESS' && reply.attemptCount===0 || reply.status==='ASSESSED' && reply.attemptCount===1)
  const report=reply.status==='ASSESSED' ? text(reply.reportId) : undefined
  if(report) check(/^rpt_[a-f0-9]{32}$/.test(report))
  check(Array.isArray(reply.items) && reply.items.length===1)
  const item=row(reply.items[0])
  check(Object.keys(item).every(k=>['itemId','itemCode','itemType','stem','displayOrder','options'].includes(k)))
  const type=index<3?'GRAMMAR':'READING'
  check(positive(item.itemId)===detail.primary[index] && item.itemType===type &&
    Array.isArray(item.options) && item.options.length>=2 && item.options.length<=32)
  const choices=item.options.map(raw=>{
    const choice=row(raw)
    check(Object.keys(choice).every(k=>['optionId','label','displayOrder'].includes(k)))
    return {id:text(choice.optionId),label:text(choice.label)}
  })
  check(new Set(choices.map(c=>c.id)).size===choices.length)
  return {session,revision:positive(reply.stateVersion),report,id:detail.primary[index],type,
    stem:text(item.stem),choices,selected:-1}
}

async function digest(value:object) {
  const encoded=new TextEncoder().encode(JSON.stringify(value))
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',encoded))
  return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('')
}

export async function workbookSubmission(question:Question):Promise<B10SubmitAttemptRequest> {
  const selected=question.choices[question.selected]
  check(selected && !question.report)
  // The owner checks these fields in exactly this order, as compact UTF-8 JSON.
  const response={itemId:question.id,sequence:0,responseType:'CHOICE',selectedOptionIds:[selected.id]} as const
  const items=[{...response,responseDigest:await digest(response)}] as const
  return {expectedStateVersion:question.revision,submissionId:'sub_'+question.session,
    submissionDigest:await digest(items),items}
}

const sessions='/assessment/sessions'
const shelf='/content/learner/curriculum/outline'
export function bindWorkbooks(model:WorkbookState,io:WorkbookIO) {
  let closed=false
  let edition=0
  let unified=false
  const active=()=>!closed && io.active()
  const ready=()=>check(active())
  function hide() {
    model.offer=undefined
    model.round=undefined
    model.page=0
  }
  function select(index:number) {
    const question=model.round?.questions[model.page]
    if(active() && !model.busy && !model.error && question && !question.report && question.choices[index]) {
      question.selected=index
    }
  }
  function page(index:number) {
    if(!model.busy && model.round?.questions[index])model.page=index
  }
  function failed(reason:unknown) {
    const status=(reason as {status?:number})?.status
    model.error=status===401||status===403?'denied':status===404||status===410?'withdrawn':
      status===409?'changed':status===422?'unsupported':'unavailable'
    if(model.error!=='unavailable')hide()
  }
  async function perform(action:()=>Promise<void>) {
    if(!active() || model.busy) return
    model.busy=true
    model.error=undefined
    try {await action()} catch(reason) {
      if(active())failed(reason)
    } finally {model.busy=false}
  }
  async function detail(unit:WorkbookUnit) {
    check(edition>0)
    const response=await io.read(shelf+'?version='+edition+'&contentCode='+encodeURIComponent(unit.code))
    ready()
    return workbookDetail(response,unit,edition)
  }
  async function feedback(question:Question) {
    check(question.report)
    // Receipt and commentary have different availability. A missing review
    // cannot invalidate a submitted answer or trigger another submission.
    try {
      const raw=await io.read('/assessment/reports/'+encodeURIComponent(question.report)+'?include=review')
      ready()
      const report=row(row(raw).data)
      if(report.reportId!==question.report)throw {status:409}
      question.review=io.parseReview(raw,String(question.id)) ?? undefined
    } catch(reason) {
      ready()
      const status=(reason as {status?:number})?.status
      if(status===401 || status===403 || status===409 || status===410)throw reason
      question.review=undefined
    }
  }
  // Tab storage contains opaque session references only. Course, permissions,
  // version, choices, grades and reviews are always re-read from their owners.
  async function restore() {
    const saved=io.recall()
    model.hasBookmark=!!saved
    if(!saved) return
    let ids:unknown
    try {ids=JSON.parse(saved)} catch {throw {status:409}}
    if(!Array.isArray(ids) || ids.length<1 || ids.length>5 || new Set(ids).size!==ids.length
        || ids.some(id=>typeof id!=='string'||!/^asess_[a-f0-9]{32}$/.test(id))) throw {status:409}
    await hydrate(ids as string[])
  }
  async function hydrate(ids:string[],expected?:WorkbookUnit) {
    const replies=await Promise.all(ids.map(id=>io.read(sessions+'/'+id)))
    ready()
    const pin=row(row(row(replies[0]).data).pin)
    const unit=model.units.find(item=>item.code===pin.contentCode && item.version===positive(pin.contentVersionId))
    if(!unit || expected && (unit.code!==expected.code||unit.version!==expected.version))throw {status:409}
    const binding=await detail(unit)
    const questions=replies.map((reply,index)=>{
      const question=workbookSession(reply,binding,index)
      check(question.session===ids[index] && (index===replies.length-1 || question.report))
      return question
    })
    await Promise.all(questions.filter(q=>q.report).map(feedback))
    ready()
    model.level=unit.level
    model.page=questions.length-1
    model.round={...binding,questions}
    model.offer=undefined
    io.remember(JSON.stringify(ids))
    model.hasBookmark=true
  }
  function load() {
    return perform(async()=>{
      hide()
      model.hasBookmark=!!io.recall()
      model.units=[]
      const [raw,outline]=await Promise.all([io.catalog(),io.read(shelf)])
      ready()
      edition=positive(row(row(outline).data).version)
      const program=row(row(outline).data).program
      unified=program!==undefined
      const available=workbookUnits(raw)
      if(program!==undefined&&!io.order)throw {status:409}
      model.units=io.order?io.order(available,program):available
      await restore()
    })
  }
  async function start(binding:PublishedUnit,prior:Question[]) {
    const index=prior.length
    const request=workbookRequest(binding,index)
    if(unified)request.clientSessionRef='workbook-ordered'
    const key=unified && prior.length?'workbook-open-next-'+prior[0].session+'-'+index:'workbook-open-'+io.newKey()
    const raw=await io.write(sessions,request,key)
    ready()
    let question=workbookSession(raw,binding,index)
    if(unified && prior.length) {
      // Idempotent opens return the original creation receipt. A peer may
      // have submitted the next item already, so recheck the live session.
      const live=await io.read(sessions+'/'+question.session)
      ready()
      const checked=workbookSession(live,binding,index)
      check(checked.session===question.session)
      question=checked
    }
    check(!prior.some(item=>item.session===question.session))
    const questions=[...prior,question]
    io.remember(JSON.stringify(questions.map(q=>q.session)))
    model.hasBookmark=true
    if(question.report)await feedback(question)
    ready()
    model.round={...binding,questions}
    model.offer=undefined
    model.level=binding.unit.level
    model.page=index
  }
  async function resumeRefs(unit:WorkbookUnit) {
    const path='/assessment/study-rounds/workbook-resume?contentCode='+encodeURIComponent(unit.code)+'&contentVersionId='+unit.version
    const raw=row(row(await io.read(path)).data)
    ready()
    check(Object.keys(raw).length===3 && raw.contentCode===unit.code && raw.contentVersionId===unit.version
      && Array.isArray(raw.sessions) && raw.sessions.length<=5 && new Set(raw.sessions).size===raw.sessions.length
      && raw.sessions.every(id=>typeof id==='string'&&/^asess_[a-f0-9]{32}$/.test(id)))
    return [...(raw as LocalWorkbookResume).sessions]
  }
  function open(unit:WorkbookUnit) {
    return perform(async()=>{
      check(!model.round && model.units.some(u=>u.code===unit.code && u.version===unit.version))
      const binding=await detail(unit)
      if(unified) {
        const previous=await resumeRefs(unit)
        if(previous.length) {
          check(previous.length<=binding.primary.length)
          model.offer={unit,sessions:previous}
          return
        }
      }
      await start(binding,[])
    })
  }
  function chooseRun(resume:boolean) {
    return perform(async()=>{
      const offer=model.offer
      check(offer && !model.round)
      if(!resume)return start(await detail(offer.unit),[])
      const fresh=await resumeRefs(offer.unit)
      if(fresh.join(',')!==offer.sessions.join(','))throw {status:409}
      await hydrate(fresh,offer.unit)
    })
  }
  async function current(round:Round) {
    const binding=await detail(round.unit)
    if(binding.primary.join(',')!==round.primary.join(','))throw {status:409}
    return binding
  }
  async function revalidate() {
    const round=model.round
    if(!active() || !round || model.busy || model.error)return
    try {await current(round)} catch(reason) {
      if(active() && !model.busy && model.round===round)failed(reason)
    }
  }
  function next() {
    const round=model.round
    if(!round || !round.questions[model.page]?.report)return
    if(model.page<round.questions.length-1)return page(model.page+1)
    if(round.questions.length<round.primary.length)return perform(async()=>start(await current(round),round.questions))
  }
  function submit() {
    const pending=model.round?.questions[model.page]
    if(!pending || pending.report || pending.selected<0)return
    return perform(async()=>{
      const round=model.round
      const q=round?.questions[model.page]
      check(round && q && !q.report)
      await current(round)
      const submission=await workbookSubmission(q)
      ready()
      const raw=await io.write(sessions+'/'+q.session+'/attempts',submission,'workbook-answer-'+q.session)
      ready()
      const receipt=row(row(raw).data)
      const report=text(receipt.reportId)
      check(receipt.sessionId===q.session && positive(receipt.itemCount)===1 &&
        /^rpt_[a-f0-9]{32}$/.test(report))
      q.report=report
      await feedback(q)
    })
  }
  function retryReview() {
    const round=model.round
    const question=round?.questions[model.page]
    if(!round || !question?.report || question.review)return
    return perform(async()=>{
      await current(round)
      await feedback(question)
    })
  }
  function back() {
    if(!active() || model.busy)return
    io.remember(null)
    model.hasBookmark=!!io.recall()
    model.error=undefined
    hide()
    if(!model.units.length)return load()
  }
  function dispose() {closed=true;model.round=undefined;model.units=[]}
  return {load,open,chooseRun,submit,page,next,select,back,revalidate,retryReview,dispose}
}
