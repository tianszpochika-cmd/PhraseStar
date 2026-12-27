import type { LocalGrammarAnswer, LocalGrammarCommand, LocalGrammarReceipt, LocalGrammarState, LocalGrammarTopic } from '../../contracts/generated/openapi'
export type Topic = LocalGrammarTopic
export const gradeLevels = ['A1','A2','B1','B2','C1','C2'] as const
export const grammarKinds = ['CHOICE','FILL_BLANK','ERROR_CORRECTION','TRANSFORM','REORDER','DISTINCTION'] as const
export type Mode = 'practice'|'report'|'mistakes'
type Action = LocalGrammarCommand['action']
type ErrorCode = 'changed'|'denied'|'auth'|'withdrawn'|'network'|'rate'|'invalid'
export type GrammarDesk = {
  level:Topic['cefrLevel']
  page?:LocalGrammarState
  busy:boolean
  error?:ErrorCode
  text:string
  selected:string
  order:string[]
  pending:boolean
}
export function grammarDesk():GrammarDesk {
  return {level:'A1',busy:false,text:'',selected:'',order:[],pending:false}
}
type IO = {
  allowed:()=>boolean
  send:(path:string,command?:LocalGrammarCommand,key?:string)=>Promise<unknown>
}
function verify(value:unknown):asserts value {
  if(!value)throw {status:409}
}
export function decodeGrammar(raw:unknown):LocalGrammarState {
  const page=(raw as {data:LocalGrammarState})?.data
  verify(page?.version==='local-grammar-v1' && Number.isSafeInteger(page.revision) && page.revision>=0
    && ['IDLE','QUESTION','FEEDBACK'].includes(page.phase) && Array.isArray(page.topics) && page.topics.length<=36
    && Number.isFinite(Date.parse(page.serverTime)))
  const seen=new Set<string>()
  for (const topic of page.topics) {
    verify(topic && grammarKinds.includes(topic.kind) && gradeLevels.includes(topic.cefrLevel)
      && topic.topicCode.startsWith(topic.cefrLevel.toLowerCase()+'-') && !seen.has(topic.topicCode)
      && topic.contentCode.startsWith('lab.practice.workbook.'+topic.cefrLevel.toLowerCase()+'.')
      && Number.isSafeInteger(topic.contentVersionId)&& topic.contentVersionId>0
      && topic.correct>=0 && topic.answered>=topic.correct && typeof topic.point==='string' && topic.point.length>0)
    seen.add(topic.topicCode)
  }
  if(page.phase==='IDLE')verify(!page.current)
  else {
    const task=page.current
    const topic=page.topics.find(t=>t.topicCode===task?.topicCode)
    verify(topic && task && typeof task.exercise?.prompt==='string' && task.exercise.prompt.length>0
      && Object.keys(task.exercise).every(k=>['prompt','options'].includes(k)))
    if(page.phase==='QUESTION')verify(!task.feedback && !topic.latest)
    else verify(task.feedback && typeof task.feedback.correct==='boolean' && task.feedback.example && task.feedback.explanation)
    const options=task.exercise.options
    if(['CHOICE','DISTINCTION','REORDER'].includes(topic.kind))verify(
      Array.isArray(options)&&options.length>=2&&options.length<=20&&new Set(options.map(o=>o.id)).size===options.length
      && options.every(o=>/^[a-z][0-9]{0,2}$/.test(o.id)&&o.label))
    else verify(!options)
  }
  return page
}
export function activeTopic(s:GrammarDesk) {
  return s.page?.topics.find(topic=>topic.topicCode===s.page?.current?.topicCode)
}
export function due(s:GrammarDesk,topic:Topic) {
  return !!s.page && !!topic.dueAt && Date.parse(topic.dueAt)<=Date.parse(s.page.serverTime)
}
export function availableLevels(s: GrammarDesk) {
  const topics = s.page?.topics ?? []
  return gradeLevels.filter(level => topics.some(topic => topic.cefrLevel === level))
}

export function answerFor(s:GrammarDesk):LocalGrammarAnswer|undefined {
  const t=activeTopic(s)
  if(!t||s.page?.phase!=='QUESTION')return
  const options=s.page.current?.exercise.options
  if(t.kind==='CHOICE'||t.kind==='DISTINCTION') {
    if(options?.some(o=>o.id===s.selected))return {selectedOptionId:s.selected}
    return
  }
  if(t.kind==='REORDER') {
    if(options&&s.order.length===options.length&&new Set(s.order).size===options.length&&options.every(o=>s.order.includes(o.id))) {
      return {orderedTokenIds:[s.order[0],s.order[1],...s.order.slice(2)]}
    }
    return
  }
  if(s.text.trim() && s.text.length<=320)return {text:s.text.trim()}
}
const path='/assessment/local-grammar'
export function bindGrammar(s:GrammarDesk,io:IO) {
  let generation=0
  // A failed submission is retryable only in this live owner view. Do not place free text in storage.
  let pending:{command:LocalGrammarCommand,key:string}|undefined
  function clearForm() {
    s.text=''
    s.selected=''
    s.order=[]
    s.pending=false
    pending=undefined
  }
  function hide() {
    generation++
    s.busy=false
    s.page=undefined
    s.error=undefined
    clearForm()
  }
  async function run(edit?:{command:LocalGrammarCommand,key:string}) {
    if(!io.allowed() || s.busy)return
    const turn=generation
    const current=()=>turn===generation && io.allowed()
    s.busy=true
    s.error=undefined
    try {
      if(edit) {
        const raw=await io.send(path,edit.command,edit.key) as {data:LocalGrammarReceipt}
        if(!current())return
        verify(raw.data.action===edit.command.action && raw.data.revision===edit.command.expectedRevision+1
          && raw.data.topicCode===edit.command.topicCode && raw.data.contentVersionId===edit.command.contentVersionId)
        pending=undefined
        s.pending=false
        s.page=undefined
        clearForm()
      }
      const response=await io.send(path)
      if(!current())return
      const fresh=decodeGrammar(response)
      if(edit)verify(fresh.revision>=edit.command.expectedRevision+1)
      s.page=fresh
      const levels = availableLevels(s)
      s.level = activeTopic(s)?.cefrLevel ?? (levels.includes(s.level) ? s.level : levels[0] ?? s.level)
      clearForm()
    } catch(error) {
      if(!current())return
      const status=(error as {status?:number})?.status
      s.error=status===401?'auth':status===403?'denied':status===404||status===410?'withdrawn':
        status===409?'changed':status===429?'rate':status===400?'invalid':'network'
      if(s.error==='invalid') {
        pending=undefined
        s.pending=false
      } else if(!['network','rate'].includes(s.error) || !pending) {
        clearForm()
        s.page=undefined
      }
    } finally {
      if(generation===turn)s.busy=false
    }
  }
  function act(action:Action,topic=activeTopic(s)) {
    if(!s.page||s.busy||!topic||pending||!io.allowed())return
    const command:LocalGrammarCommand={action,topicCode:topic.topicCode,contentVersionId:topic.contentVersionId,expectedRevision:s.page.revision}
    if(action==='ANSWER') {
      const answer=answerFor(s)
      if(!answer)return
      command.answer=answer
    }
    pending={command,key:crypto.randomUUID()}
    s.pending=true
    return run(pending)
  }
  function choose(id:string) {
    if(s.busy||s.pending||s.page?.phase!=='QUESTION'||!s.page.current?.exercise.options?.some(o=>o.id===id))return
    if(activeTopic(s)?.kind==='REORDER') {
      const index=s.order.indexOf(id)
      if(index>=0)s.order.splice(index,1)
      else s.order.push(id)
    } else s.selected=id
  }
  return {hide,act,choose,reload:()=>run(),retry:()=>run(pending)}
}
