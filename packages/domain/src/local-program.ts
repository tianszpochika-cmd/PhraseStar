import type { LocalOutlineBook,LocalOutlineProgram,LocalProgramSource } from '../../contracts/generated/openapi'
type Mutable<T> = T extends readonly (infer E)[] ? Mutable<E>[] : T extends object ? {[P in keyof T]:Mutable<T[P]>} : T
export type Program=Mutable<LocalOutlineProgram>
export type Course=Program['courses'][number]
export type Chapter=Course['chapters'][number]
export type Lesson=Chapter['lessons'][number]
export type Source=LocalProgramSource
export const programLevels=['A1','A2','B1','B2','C1','C2'] as const
const unsafe=/[<>@\p{Cc}\p{Cf}\p{Cs}]|:\/\/|javascript:|data:|www\.|bearer\s|password|private.key|access.token|cookie:|[0-9]{7}/iu
const code=/^lab\.practice\.[a-z0-9._-]{1,100}$/
const workbook=/^lab\.practice\.workbook\.([abc][12])\.([1-9][0-9]?)$/
const id=/^[a-z][a-z0-9._-]{1,63}$/
const text=(v:unknown,length:number):v is string=>typeof v==='string'&&!!v&&v.trim()===v&&v.length<=length&&!unsafe.test(v)
const strings=(v:unknown,pattern:RegExp):v is string=>typeof v==='string'&&pattern.test(v)
const shape=(v:unknown,keys:string[])=>v!==null&&typeof v==='object'&&!Array.isArray(v)
  && Object.keys(v).length===keys.length&&keys.every(key=>Object.hasOwn(v,key))
const group=(v:unknown,limit:number)=>Array.isArray(v)&&v.length>0&&v.length<=limit
const lessonKeys=['contentCode','sourceVersion','title','goal','minutes','prerequisites']

export function sourceIndex(sources:readonly Source[]) {
  const index=new Map<string,Source>()
  if(!Array.isArray(sources)||sources.length>271)throw new Error('INVALID_SOURCE_SET')
  for(const source of sources){
    if(!shape(source,['contentCode','sourceVersion','sourceDigest','title','goal','level','kind','mediaCount']) ||
      !strings(source.contentCode,code)||!strings(source.sourceVersion,/^[1-9]\d{0,18}$/) ||
      !strings(source.sourceDigest,/^[a-f0-9]{64}$/)||!programLevels.includes(source.level) ||
      !text(source.title,160)||!text(source.goal,512)||index.has(source.contentCode) ||
      !Number.isSafeInteger(source.mediaCount)||source.mediaCount<0||source.mediaCount>10000)throw new Error('INVALID_PROGRAM_SOURCE')
    const match=workbook.exec(source.contentCode)
    if(match ? source.kind!=='WORKBOOK'||source.level!==match[1].toUpperCase() : source.kind!=='BASE')throw new Error('INVALID_SOURCE_TYPE')
    index.set(source.contentCode,source)
  }
  return index
}
export function programIssue(data:unknown,sources?:ReadonlyMap<string,Source>) {
  if(!shape(data,['courses']))return 'invalid'
  const {courses}=data as Program
  if(!group(courses,12))return 'needCourse'
  const seen=new Set<string>()
  const ids=new Set<string>()
  const unique=(value:unknown)=>strings(value,id)&&!ids.has(value)&&!!ids.add(value)
  for(const course of courses) {
    if(!shape(course,['courseId','title','goal','chapters'])||!unique(course.courseId)
      ||!text(course.title,160)||!text(course.goal,512))return 'invalid'
    if(!group(course.chapters,24))return 'needChapter'
    for(const chapter of course.chapters){
      if(!shape(chapter,['chapterId','level','label','lessons'])||!unique(chapter.chapterId)
        ||!text(chapter.label,160)||!programLevels.includes(chapter.level))return 'invalid'
      if(!group(chapter.lessons,100))return 'needUnit'
      for(const lesson of chapter.lessons) {
        if(!shape(lesson,sources?[...lessonKeys,'sourceDigest']:lessonKeys)||!strings(lesson.contentCode,code)
          ||!strings(lesson.sourceVersion,/^[1-9]\d{0,18}$/)||!text(lesson.title,160)||!text(lesson.goal,512))return 'invalid'
        if(!Number.isSafeInteger(lesson.minutes)||lesson.minutes<1||lesson.minutes>180)return 'duration'
        if(seen.has(lesson.contentCode)||seen.size>=271)return 'duplicate'
        if(!Array.isArray(lesson.prerequisites)||lesson.prerequisites.length>12
          ||new Set(lesson.prerequisites).size!==lesson.prerequisites.length
          ||lesson.prerequisites.some(key=>!seen.has(key)))return 'sequence'
        if(sources) {
          const source=sources.get(lesson.contentCode)
          if(!source||source.sourceDigest!==lesson.sourceDigest||source.sourceVersion!==lesson.sourceVersion
            ||source.level!==chapter.level)return 'changed'
        }
        const match=workbook.exec(lesson.contentCode)
        if(match && match[1].toUpperCase()!==chapter.level)return 'changed'
        seen.add(lesson.contentCode)
      }
    }
  }
}
export const flatten=(p:Program)=>p.courses.flatMap(c=>c.chapters.flatMap(h=>h.lessons))
export function fromSource(row:Source):Lesson{
  return {contentCode:row.contentCode,sourceVersion:row.sourceVersion,sourceDigest:row.sourceDigest,title:row.title,
    goal:row.goal,minutes:row.kind==='BASE'?18:['B2','C1','C2'].includes(row.level)?19:14,prerequisites:[]}
}
export function seedProgram(book:LocalOutlineBook,sources:ReadonlyMap<string,Source>,
  copy:{everyday:string;workbooks:string;review:string}):Program {
  const course:Course={courseId:'daily',title:book.title,goal:copy.everyday,chapters:book.chapters.map(ch=>({
    chapterId:'daily-'+ch.level.toLowerCase(),level:ch.level,label:ch.label,
    lessons:ch.lessons.map(unit=>{
      const source=sources.get(unit.contentCode)
      if(!source||source.kind!=='BASE'||source.sourceVersion!==unit.sourceVersion)throw new Error('BASE_UNAVAILABLE')
      return {...fromSource(source),title:unit.title,goal:unit.goal,prerequisites:[...unit.prerequisites]}
    })}))}
  const extra:Course={courseId:'workbooks',title:copy.workbooks,goal:copy.review,chapters:[]}
  const all=[...sources.values()].filter(s=>s.kind==='WORKBOOK')
  for(const level of programLevels){
    const rows=all.filter(s=>s.level===level).sort((a,b)=>Number(a.contentCode.split('.').pop())-Number(b.contentCode.split('.').pop()))
    if(rows.length)extra.chapters.push({chapterId:'workbook-'+level.toLowerCase(),label:level,level,lessons:rows.map(fromSource)})
  }
  const draft={courses:extra.chapters.length?[course,extra]:[course]}
  if(programIssue(draft,sources))throw new Error('INVALID_ARRANGEMENT')
  return draft
}

export function moveProgramEntry<T>(entries:T[],current:number,target:number) {
  if(!Number.isInteger(current)||!Number.isInteger(target)||current<0||current>=entries.length||target<0||target>=entries.length)return current
  entries.splice(target,0,entries.splice(current,1)[0])
  return target
}
export function canRemove(program:Program,lessons:Lesson[]) {
  const removing=new Set(lessons.map(row=>row.contentCode))
  return !flatten(program).some(lesson=>!removing.has(lesson.contentCode)&&lesson.prerequisites.some(code=>removing.has(code)))
}
export function visibleProgram(value:unknown) {
  if(value===undefined)return undefined
  if(programIssue(value))throw new Error('INVALID_LEARNER_PROGRAM')
  return value as LocalOutlineProgram
}

// A course reference may narrow the visible set, never add an unpublished B9 card.
export function workbookOrder<T extends {code:string;version:number;title:string;goal:string;level:string;order:number}>(
    units:T[],raw:unknown):T[] {
  const program=visibleProgram(raw)
  if(!program)return units
  const live=new Map(units.map(u=>[u.code,u]))
  const counts=new Map<string,number>()
  const output:T[]=[]
  for(const course of program.courses)for(const chapter of course.chapters)for(const unit of chapter.lessons) {
    if(!workbook.test(unit.contentCode))continue
    const match=live.get(unit.contentCode)
    if(!match||unit.sourceVersion!==String(match.version)||chapter.level!==match.level)throw {status:409}
    const order=(counts.get(match.level)??0)+1
    counts.set(match.level,order)
    output.push({...match,title:unit.title,goal:unit.goal,order})
  }
  return output
}
