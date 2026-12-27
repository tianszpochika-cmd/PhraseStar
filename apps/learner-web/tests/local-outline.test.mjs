import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
const { shelfSnapshot,outlineReader,localWordProblem }=await import('../../../packages/domain/src/local-outline.ts')
const code=index=>'lab.practice.unit'+index
const chapter=(level,offset)=>({
  level,label:level,
  lessons:Array.from({length:30},(_,i)=>({
    contentCode:code(offset+i),title:'Lesson '+i,goal:'Read',sourceVersion:String(offset+i+1),prerequisites:i===0?[]:[code(offset+i-1)]
  }))
})
function data() {
  return {version:1,title:'Synthetic',chapters:[chapter('A1',0),chapter('A2',30),chapter('B1',60)]}
}
function lesson(unit) {
  return {...unit,paragraphs:['A local reading.'],grammar:'A phrase',words:Array.from({length:5},(_,i)=>({
    headword:'Word '+i,forms:[],derivations:[],collocations:[],synonyms:[],examples:[]
  }))}
}

test('L10-04 lexical fields bound list sizes, content, case-folded duplicates and line length',()=>{
  assert.equal(localWordProblem('collocations',['above a shop · 在商店楼上']),undefined)
  assert.equal(localWordProblem('forms',['offices','OFFICES']),'duplicate')
  assert.equal(localWordProblem('derivations',['<b>']),'unsafe')
  assert.equal(localWordProblem('synonyms',['https://local.invalid']),'unsafe')
  assert.equal(localWordProblem('examples',['one','two','three','four']),'tooMany')
  assert.equal(localWordProblem('examples',['a'.repeat(351)]),'tooLong')
  assert.equal(localWordProblem('collocations',['b'.repeat(160)]),undefined)
  assert.equal(localWordProblem('forms',['abc\u0001']),'unsafe')
})

test('L10-03 presentation drops mixed pins, missing prerequisites, hidden fields and cyclic sequences',()=>{
  const initial=data()
  const pin={version:1,unit:initial.chapters[0].lessons[0]}
  const detail={...data(),lesson:lesson(pin.unit)}
  assert.equal(shelfSnapshot({data:detail},pin).lesson.words.length,5)
  for (const alter of [
    item=>item.version=2,
    item=>item.lesson.sourceVersion='2',
    item=>item.lesson.words[2].answerRule='A',
    item=>item.chapters[1].lessons.pop(),
    item=>item.chapters[2].lessons[0].questionIds=['3'],
    item=>item.chapters[0].lessons[0].prerequisites=['lab.practice.missing'],
    item=>item.chapters[0].lessons[0].prerequisites=[code(1)],
  ]) {
    const clone=structuredClone(detail)
    alter(clone)
    assert.throws(()=>shelfSnapshot({data:clone},pin))
  }
})

test('L10-03 a denied refresh cannot leave a stale lesson or display a late response',async()=>{
  const model={busy:false,chapter:0}
  let response,requests=0
  const reader=outlineReader(model,async path=>{
    if(++requests===1) return {data:data()}
    if(requests===2) {assert.ok(path.endsWith('?version=1&contentCode='+code(0)));return new Promise(resolve=>response=resolve)}
    throw {status:403}
  })
  await reader.load()
  const selected=model.data.chapters[0].lessons[0]
  const delayed=reader.load(selected)
  assert.equal(model.data,undefined)
  await reader.load()
  assert.equal(model.error,'denied')
  response({data:{...data(),lesson:lesson(selected)}})
  await delayed
  assert.equal(model.data,undefined)
  assert.equal(model.error,'denied')
  reader.dispose()
  await reader.load()
  assert.equal(requests,3)
})
