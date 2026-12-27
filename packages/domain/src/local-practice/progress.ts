import type { LocalSkillCommand,LocalSkillProgress,LocalSkillRepair } from '../../../contracts/generated/openapi'
type Raw=Record<string,unknown>
const object=(value:unknown):value is Raw=>!!value && typeof value==='object' && !Array.isArray(value)
const natural=(value:unknown):value is number=>typeof value==='number' && Number.isSafeInteger(value) && value>=0
const paper=(value:unknown)=>typeof value==='string' && ['CET4','CET6','checkpoint'].includes(value)
const skill=(value:unknown)=>typeof value==='string' && ['vocabulary','grammar','reading'].includes(value)
const word=(value:unknown):value is string=>typeof value==='string' && !!value.trim() && value.length<=1024
function check(valid:unknown):asserts valid { if(!valid) throw new Error('Invalid skills report') }
function keys(value:Raw,allowed:string[]) { check(Object.keys(value).every(key=>allowed.includes(key))) }

export function progressSnapshot(raw:unknown) {
  const value=object(raw)?raw.data:undefined
  check(object(value) && natural(value.revision) && typeof value.unlocked==='boolean' && Array.isArray(value.history)
    && !value.history.length && object(value.progress))
  keys(value,['revision','unlocked','history','progress'])
  const report=value.progress
  const counts=['serverNow','exams','expired','dictations','dictationMatches','writings','repairs','repairMatches']
  keys(report,[...counts,'skills','mistakes','speaking'])
  if(report.speaking!==undefined) {
    const section=report.speaking
    check(object(section) && natural(section.repeat) && natural(section.shadow) && natural(section.again)
      && section.again<=section.repeat+section.shadow)
    keys(section,['repeat','shadow','again'])
  }
  check(counts.every(field=>natural(report[field])) && Number(report.dictations)>=Number(report.dictationMatches)
    && Number(report.repairs)>=Number(report.repairMatches) && Array.isArray(report.skills) && report.skills.length<=9
    && Array.isArray(report.mistakes) && report.mistakes.length<=12)
  const skills=new Set<string>(),items=new Set<string>()
  let total=0
  for(const group of report.skills) {
    check(object(group) && paper(group.paper) && skill(group.skill) && natural(group.total) && group.total>0
      && natural(group.correct) && natural(group.unanswered) && natural(group.unclassified)
      && group.correct+group.unanswered+group.unclassified<=group.total)
    keys(group,['paper','skill','correct','total','unanswered','unclassified'])
    skills.add(String(group.paper)+'/'+group.skill)
    total+=group.total
  }
  check(skills.size===report.skills.length && total===Number(report.exams)*4)
  for(const item of report.mistakes) {
    check(object(item) && paper(item.paper) && skill(item.skill) && natural(item.question) && item.question<4
      && natural(item.wrongCount) && item.wrongCount>0 && typeof item.due==='boolean'
      && typeof item.state==='string' && ['PENDING_RETRY','DELAY_VERIFY_D1','DELAY_VERIFY_D7','MASTERED'].includes(item.state))
    keys(item,['paper','skill','question','wrongCount','state','due','nextAt','variantRef','exercise'])
    check(item.state==='MASTERED' ? !item.due && item.nextAt===undefined
      : natural(item.nextAt) && (item.nextAt<=Number(report.serverNow))===item.due)
    check(skills.has(String(item.paper)+'/'+item.skill))
    items.add(String(item.paper)+'/'+item.question)
    if(item.variantRef!==undefined || item.exercise!==undefined) {
      check(item.due && object(item.exercise) && item.exercise.skill===item.skill && word(item.exercise.stem)
        && Array.isArray(item.exercise.options) && item.exercise.options.length===3 && item.exercise.options.every(word)
        && new Set(item.exercise.options).size===3 && typeof item.variantRef==='string' && /^[a-f0-9]{64}$/.test(item.variantRef))
      keys(item.exercise,['skill','stem','options'])
    }
  }
  check(items.size===report.mistakes.length)
  return {revision:value.revision,report:report as LocalSkillProgress}
}

export type ProgressState = {
  revision:number
  busy:boolean
  pending:boolean
  report?:LocalSkillProgress
  feedback?:'done'|'again'
  error?:'invalid'|'denied'|'unavailable'|'stale'
}
type Transport=(path:string,command?:LocalSkillCommand,key?:string)=>Promise<unknown>
export function bindProgress(model:ProgressState,skillsRoute:typeof import('./account').skillsRoute,transport:Transport,saved:()=>void,readOnly:boolean) {
  let closed=false
  let pending:{body:LocalSkillCommand,key:string,matches:number}|undefined
  async function refresh() {
    if(closed || model.busy) return
    model.busy=true
    model.error=model.feedback=undefined
    try {
      const retry=pending
      if(retry) {
        const reply=await transport(skillsRoute,retry.body,retry.key)
        if(closed) return
        check(object(reply) && object(reply.data) && reply.data.revision===retry.body.expectedRevision+1)
      }
      const value=await transport(skillsRoute+'?include=progress')
      if(closed) return
      const current=progressSnapshot(value)
      check(current.revision>=model.revision+(retry?1:0))
      model.revision=current.revision
      model.report=current.report
      pending=undefined
      model.pending=false
      if(retry) {
        if(current.revision===retry.body.expectedRevision+1) {
          model.feedback=current.report.repairMatches>retry.matches?'done':'again'
        }
        saved()
      }
    } catch (error) {
      if(closed) return
      const status=object(error)?error.status:undefined
      model.error=status===401 || status===403?'denied':status===409?'stale'
        :status===400 || status===422?'invalid':'unavailable'
      model.report=undefined
      if(model.error!=='unavailable'){pending=undefined;model.pending=false}
    } finally { if(!closed) model.busy=false }
  }
  async function answer(item:LocalSkillRepair,option:number) {
    if(readOnly || model.busy || pending || closed || !model.report || !item.due || !item.variantRef || !item.exercise
        || !natural(option) || option>2 || !model.report.mistakes.some(row=>row.variantRef===item.variantRef)) return
    pending={body:{action:'REPAIR',expectedRevision:model.revision,paper:item.paper,
      question:item.question,variantRef:item.variantRef,option},key:crypto.randomUUID(),matches:model.report.repairMatches}
    model.pending=true
    await refresh()
  }
  function dispose(){closed=true;pending=undefined;model.report=undefined;model.pending=false}
  return {refresh,answer,dispose}
}
