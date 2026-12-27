import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
import { workbooks } from '../../../scripts/content/practice-workbooks.mjs'
import { practiceUnits,workbookPracticeUnits } from '../../../scripts/content/local-practice-units.mjs'
const {programIssue,seedProgram,sourceIndex,visibleProgram,canRemove,moveProgramEntry,flatten}=await import('../../../packages/domain/src/local-program.ts')
const originals=practiceUnits()
const additional=workbookPracticeUnits(workbooks())
const all=[...originals,...additional]
const records=all.map((r,i)=>({contentCode:r.contentCode,sourceVersion:String(i+1),sourceDigest:r.content.contentHash,
  title:r.content.title,goal:r.content.summary,level:r.content.targetLevel,kind:i<90?'BASE':'WORKBOOK',mediaCount:0}))
const source=sourceIndex(records)
const book={title:'Original',
  chapters:['A1','A2','B1'].map(level=>({label:level,level,lessons:records.slice(0,90).filter(r=>r.level===level)
    .map((r,i,rows)=>({...r,prerequisites:i?[rows[i-1].contentCode]:[]}))}))}
const seed=()=>seedProgram(book,source,{everyday:'Review',workbooks:'Extension',review:'Practice'})
test('all actual course codes have a unique slot and workbooks use numeric order',()=>{
  const p=seed()
  assert.equal(flatten(p).length,271)
  assert.equal(new Set(flatten(p).map(item=>item.contentCode)).size,271)
  assert.deepEqual(p.courses[1].chapters.map(c=>c.lessons.length),[18,28,40,40,30,25])
  assert.equal(p.courses[1].chapters[4].lessons[9].contentCode,'lab.practice.workbook.c1.10')
  assert.equal(programIssue(p,source),undefined)
  assert.throws(()=>visibleProgram(p))
  assert.throws(()=>sourceIndex([...records,records[0]]))
  const publicCopy=structuredClone(p)
  for(const unit of flatten(publicCopy))delete unit.sourceDigest
  assert.equal(visibleProgram(publicCopy).courses.length,2)
})
test('moves, cross-chapter links, duplicate IDs and dangling prerequisites fail before save',()=>{
  const p=seed()
  const chapter=p.courses[0].chapters[0]
  assert(!canRemove(p,[chapter.lessons[0]]))
  assert(canRemove(p,[chapter.lessons.at(-1)]))
  assert.equal(moveProgramEntry(chapter.lessons,1,0),0)
  assert.equal(programIssue(p,source),'sequence')
  moveProgramEntry(chapter.lessons,0,1)
  assert.equal(programIssue(p,source),undefined)
  chapter.lessons[0].prerequisites=['unknown']
  assert.equal(programIssue(p,source),'sequence')
  chapter.lessons[0].prerequisites=[]
  p.courses[1].courseId=p.courses[0].courseId
  assert.equal(programIssue(p,source),'invalid')
})
test('unknown authoring keys and changed source pins cannot be silently projected',()=>{
  const p=seed()
  const first=flatten(p)[0]
  const missing=new Map(source)
  missing.delete(first.contentCode)
  assert.equal(programIssue(p,missing),'changed')
  first.sourceVersion='100001'
  assert.equal(programIssue(p,source),'changed')
  first.sourceVersion='1'
  first.minutes=181
  assert.equal(programIssue(p,source),'duration')
  first.minutes=18
  first.allowsLearning=true
  assert.equal(programIssue(p,source),'invalid')
  delete first.allowsLearning
  p.courses[1].chapters[0].lessons.push(first)
  assert.equal(programIssue(p,source),'duplicate')
})

test('workbooks obey the published subset, exact version and instructor order',async()=>{
  const {workbookOrder}=await import('../../../packages/domain/src/local-program.ts')
  const data=seed()
  const units=flatten(data).filter(u=>u.contentCode.includes('.workbook.')).map(unit=>({
    code:unit.contentCode,level:source.get(unit.contentCode).level,version:Number(unit.sourceVersion),title:unit.title,goal:unit.goal,order:0,
  }))
  for(const unit of flatten(data))delete unit.sourceDigest
  const first=data.courses[1].chapters[0].lessons
  moveProgramEntry(first,1,0)
  first.splice(2,1)
  const active=workbookOrder(units,data)
  assert.equal(active.length,180)
  assert.equal(active[0].code,'lab.practice.workbook.a1.2')
  assert.equal(active[1].code,'lab.practice.workbook.a1.1')
  assert.throws(()=>workbookOrder(units.slice(1),data))
  assert.throws(()=>workbookOrder(units.map(u=>({...u,version:u.version+1})),data))
})
