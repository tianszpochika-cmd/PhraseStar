import type { LocalOutlineShelf,LocalOutlineWord,LocalShelfUnit,LocalOutlineProgram } from '../../contracts/generated/openapi'

export const localWordFields = ['forms','derivations','collocations','synonyms','examples'] as const
export function localWordProblem(field:typeof localWordFields[number],values:readonly string[]) {
  const length=field==='examples'?350:field==='collocations'?160:90
  if (values.length>(field==='examples'?3:6)) return 'tooMany'
  if (values.some(value=>typeof value!=='string' || value.length>length)) return 'tooLong'
  if (values.some(value=>!value.trim() || value!==value.trim() ||
      /[<>@\p{Cc}\p{Cf}\p{Cs}]|:\/\/|javascript:|data:|www\.|bearer\s|password|private.key|access.token|cookie:|[0-9]{7}/iu.test(value))) return 'unsafe'
  if(new Set(values.map(value=>value.toLowerCase())).size!==values.length) return 'duplicate'
  return undefined
}
type Raw = Record<string,unknown>
const object = (raw:unknown):raw is Raw => !!raw && typeof raw==='object' && !Array.isArray(raw)
function ensure(test:unknown):asserts test { if (!test) throw new Error('Invalid local outline') }
function fields(raw:unknown,names:string[]):asserts raw is Raw {
  ensure(object(raw) && Object.keys(raw).length===names.length && names.every(name=>Object.hasOwn(raw,name)))
}
const text = (value:unknown):value is string => typeof value==='string' && !!value.trim() && value.length<=5000
const code = (value:unknown):value is string => typeof value==='string' && /^lab\.practice\.[a-z0-9._-]{1,100}$/.test(value)
const keys = ['contentCode','sourceVersion','title','goal','prerequisites']

export function validateWord(row:unknown): asserts row is LocalOutlineWord {
  fields(row,['headword',...localWordFields])
  ensure(text(row.headword))
  for (const field of localWordFields) {
    const list = row[field]
    ensure(Array.isArray(list) && list.every(text) && !localWordProblem(field,list))
  }
}

type ProgramCheck=(value:unknown)=>LocalOutlineProgram|undefined
export function shelfSnapshot(raw:unknown,pin?:{version:number,unit:LocalShelfUnit},checkProgram?:ProgramCheck):LocalOutlineShelf {
  const data=object(raw)?raw.data:null
  const hasProgram=object(data)&&Object.hasOwn(data,'program')
  fields(data,['version','title','chapters',...(pin?['lesson']:[]),...(hasProgram?['program']:[])])
  ensure(text(data.title) && typeof data.version==='number' && Number.isSafeInteger(data.version) && data.version>0)
  ensure(Array.isArray(data.chapters) && data.chapters.length===3)
  const seen=new Set<string>()
  const sourceLevels=new Map<string,string>()
  const sourceVersions=new Map<string,string>()
  for(const [index,chapter] of data.chapters.entries()) {
    fields(chapter,['level','label','lessons'])
    ensure(chapter.level===['A1','A2','B1'][index] && text(chapter.label) && Array.isArray(chapter.lessons) && chapter.lessons.length===30)
    for(const item of chapter.lessons) {
      fields(item,keys)
      ensure(code(item.contentCode) && !seen.has(item.contentCode) && text(item.title) && text(item.goal)
        && typeof item.sourceVersion==='string' && /^[1-9]\d{0,18}$/.test(item.sourceVersion)
        && Array.isArray(item.prerequisites) && item.prerequisites.every(previous => seen.has(previous)))
      seen.add(item.contentCode)
      sourceLevels.set(item.contentCode,chapter.level)
      sourceVersions.set(item.contentCode,item.sourceVersion)
    }
  }
  if(hasProgram){
    const program=checkProgram?.(data.program)
    ensure(program)
    let pinned=false
    for(const course of program.courses)for(const chapter of course.chapters)for(const unit of chapter.lessons) {
      if(!unit.contentCode.startsWith('lab.practice.workbook.'))ensure(
        sourceLevels.get(unit.contentCode)===chapter.level && sourceVersions.get(unit.contentCode)===unit.sourceVersion)
      if(pin && unit.contentCode===pin.unit.contentCode)pinned=true
    }
    if(pin)ensure(pinned)
  }
  if(pin) {
    const row=data.lesson
    fields(row,[...keys,'grammar','paragraphs','words'])
    ensure(data.version===pin.version && row.contentCode===pin.unit.contentCode && seen.has(pin.unit.contentCode)
      && row.sourceVersion===pin.unit.sourceVersion && row.title===pin.unit.title && row.goal===pin.unit.goal
      && JSON.stringify(row.prerequisites)===JSON.stringify(pin.unit.prerequisites)
      && text(row.grammar) && Array.isArray(row.paragraphs) && row.paragraphs.length && row.paragraphs.every(text)
      && Array.isArray(row.words) && row.words.length===5)
    row.words.forEach(validateWord)
  }
  return data as LocalOutlineShelf
}

export function outlineFailure(reason:unknown) {
  const status = object(reason)?reason.status:undefined
  return status===401 || status===403?'denied':status===404 || status===410?'missing'
    :status===409?'conflict':status===400 || status===422?'invalid':'unavailable'
}

export type OutlineReader = {
  busy:boolean
  chapter:number
  data?:LocalOutlineShelf
  error?:ReturnType<typeof outlineFailure>
}
export function outlineReader(model:OutlineReader,fetch:(path:string)=>Promise<unknown>,checkProgram?:ProgramCheck) {
  let generation=0
  let closed=false
  const path='/content/learner/curriculum/outline'
  async function load(unit?:LocalShelfUnit) {
    if(closed) return
    const pin=unit && model.data ? {version:model.data.version,unit}:undefined
    const next=++generation
    model.busy=true
    model.error=undefined
    model.data=undefined
    try {
      const response=await fetch(path+(pin?'?version='+pin.version+'&contentCode='+encodeURIComponent(pin.unit.contentCode):''))
      if(next===generation) model.data=shelfSnapshot(response,pin,checkProgram)
    } catch (error) {
      if(next===generation) model.error=outlineFailure(error)
    } finally { if(next===generation) model.busy=false }
  }
  function dispose() { closed=true; generation++; model.data=undefined; model.busy=false }
  return {load,dispose}
}
