import type { LocalSkillCommand, LocalPracticeState, LocalPracticeResult } from '../../../contracts/generated/openapi'

type Failure = 'denied'|'invalid'|'stale'|'unavailable'|'failure'
type Input = Omit<LocalSkillCommand,'expectedRevision'>
type Transport=(path:string,body?:LocalSkillCommand,key?:string)=>Promise<unknown>
type Model={
  data?:LocalPracticeState
  revision:number
  busy:boolean
  pending:boolean
  error?:Failure
  saved?:LocalSkillCommand['action']
  result?:LocalPracticeResult
}
export const workshopState=():Model=>({revision:0,busy:false,pending:false})
const route='/assessment/local-skills'
const ok=(n:unknown,min=0,max=Number.MAX_SAFE_INTEGER):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=max
const record=(n:unknown):n is Record<string,unknown>=>typeof n==='object'&&!!n&&!Array.isArray(n)
const text=(s:unknown):s is string=>typeof s==='string'&&!!s.trim()
const hash=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const lesson=(s:unknown):s is string=>typeof s==='string'&&/^lab[.]practice[.][a-z0-9.-]{1,105}$/.test(s)
const level=(s:unknown)=>typeof s==='string'&&/^[ABC][12]$/.test(s)
const validId=(id:unknown):id is string=>typeof id==='string'&&/^skill_[a-f0-9]{32}$/.test(id)
const sound=(r:Record<string,unknown>)=>ok(r.pairId,1,1000000)&&(r.side==='LEFT'||r.side==='RIGHT')
const prompt=(r:Record<string,unknown>)=>ok(r.promptId,1,18)&&hash(r.promptPin)
const segment=(r:Record<string,unknown>)=>lesson(r.courseCode)&&ok(r.courseVersion,1)&&ok(r.exerciseIndex,0,2)
const answer=(r:unknown)=>record(r)&&validId(r.attemptId)&&ok(r.completedAt,1)&&typeof r.matched==='boolean'
  && !('text' in r||'draftText' in r||'audio' in r) && (r.activity==='COURSE_DICTATION'&&segment(r)
  || r.activity==='SOUND_ANSWER'&&sound(r) || r.activity==='WRITE_REVIEW'&&prompt(r)&&['again','done'].includes(String(r.reflection)))

/** Parse only a server-authored personal workspace. Never invent a score if a
 * worksheet is unavailable or the server returned a different lesson. */
export function parseWorkshop(raw:unknown,code?:string) {
  const data=record(raw)?raw.data:null
  const v=record(data)?data.practice:undefined
  if(!record(data)||!ok(data.revision)||data.active||!record(v)||!record(v.source)
    ||v.source.edition!=='local-course-skills-v1') throw Error('Invalid personal practice')
  const {courses,course,writing}=v.source
  if(!Array.isArray(courses)||courses.length>400||!courses.every(c=>record(c)&&lesson(c.courseCode)
    &&ok(c.courseVersion,1)&&text(c.title)&&level(c.level))||new Set(courses.map(c=>c.courseCode)).size!==courses.length)
    throw Error('Invalid course list')
  if(code!==undefined || course!==undefined) {
    if(!record(course)||course.courseCode!==code||!code||!courses.some(c=>c.courseCode===code
      &&c.courseVersion===course.courseVersion&&c.level===course.level&&c.title===course.title)
      ||!Array.isArray(course.segments)||course.segments.length!==3
      ||!course.segments.every(s=>record(s)&&text(s.text)&&text(s.translation)&&hash(s.contentDigest)&&hash(s.clipId)))
      throw Error('Invalid lesson')
  }
  if(!Array.isArray(writing)||writing.length!==18||!writing.every((p,i)=>record(p)&&prompt(p)&&p.promptId===i+1
    &&p.level===['A1','A2','B1','B2','C1','C2'][Math.floor(i/3)]
    &&p.mode===['TRANSLATE','IMITATE','CORRECT'][i%3]&&text(p.prompt)&&text(p.promptEn)&&text(p.tip)&&text(p.tipEn)
    &&Array.isArray(p.references)&&p.references.length>=2&&p.references.length<=5&&p.references.every(text)))
    throw Error('Invalid worksheet')
  if(!Array.isArray(v.bookmarks)||v.bookmarks.length>1200||!v.bookmarks.every(r=>record(r)&&segment(r)
    &&courses.some(c=>c.courseCode===r.courseCode&&c.courseVersion===r.courseVersion)
    &&ok(r.positionMs,0,120000)&&ok(r.updatedAt,1)&&[50,75,100,125,150,200].includes(Number(r.ratePct))
    &&typeof r.ratePct==='number'&&typeof r.favorite==='boolean')
    ||!Array.isArray(v.sounds)||v.sounds.length>96||!v.sounds.every(r=>record(r)&&sound(r)&&ok(r.attempts,1)
    &&ok(r.misses,0,r.attempts)&&ok(r.updatedAt,1)&&typeof r.needsRetry==='boolean')
    ||!Array.isArray(v.drafts)||v.drafts.length>18||!v.drafts.every(r=>record(r)&&prompt(r)&&ok(r.updatedAt,1)
    &&text(r.draftText)&&r.draftText.length<=1000)
    ||!Array.isArray(v.recent)||v.recent.length>20||!v.recent.every(answer))
    throw Error('Invalid practice progress')
  return {data:v as LocalPracticeState,revision:data.revision}
}

export function bindWorkshop(model:Model,request:Transport,onSaved:()=>void) {
  let generation=0,disposed=false
  let pending:{command:LocalSkillCommand;key:string}|undefined
  let code:string|undefined
  function clear() {
    generation++
    disposed=true
    pending=undefined
    model.error=model.data=model.saved=model.result=undefined
    model.busy=model.pending=false
  }
  async function load(selected?:string) {
    if(disposed||model.busy||selected!==undefined&&!lesson(selected))return
    if(!pending) code=selected
    const current=++generation
    const live=()=>current===generation&&!disposed
    model.busy=true
    model.error=model.result=model.saved=undefined
    try {
      let receipt:{id:string;revision:number}|undefined
      if(pending) {
        const raw=await request(route,pending.command,pending.key)
        if(!live())return
        const saved=record(raw)?raw.data:null
        if(!record(saved)||!validId(saved.attemptId)||saved.revision!==pending.command.expectedRevision+1)
          throw Error('Invalid practice receipt')
        receipt={id:saved.attemptId,revision:saved.revision}
      }
      const raw=await request(route+'?include=practice'+(code?'&courseCode='+encodeURIComponent(code):''))
      if(!live())return
      const next=parseWorkshop(raw,code)
      if(next.revision<(receipt?.revision??model.revision))throw Error('Stale practice projection')
      model.data=next.data
      model.revision=next.revision
      if(receipt&&pending) {
        model.saved=pending.command.action
        model.result=next.data.recent.find(item=>item.attemptId===receipt.id)
        pending=undefined
        model.pending=false
        onSaved()
      }
      return true
    } catch(error) {
      if(!live())return
      const status=record(error)?error.status:undefined
      model.error=status===401||status===403?'denied':status===409?'stale':status===400||status===422?'invalid'
        :status===503||status===404?'unavailable':'failure'
      if([400,401,403,404,409,422].includes(Number(status))) {
        pending=undefined
        model.pending=false
      }
      if(model.error==='denied'||model.error==='unavailable')model.data=undefined
    } finally { if(live())model.busy=false }
  }
  function send(input:Input) {
    if(disposed||!model.data||pending||model.busy||model.error)return
    pending={command:{...input,expectedRevision:model.revision},key:crypto.randomUUID()}
    model.pending=true
    return load(code)
  }
  return {load,send,retry:()=>load(model.error==='unavailable'&&!pending?undefined:code),clear}
}
