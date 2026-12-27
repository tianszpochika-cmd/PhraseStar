import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {workbooks} from '../../scripts/content/practice-workbooks.mjs'
import {practiceUnits,workbookPracticeUnits} from '../../scripts/content/local-practice-units.mjs'
import {workbookExplanations,completeWorkbookStem} from '../../scripts/content/local-course-explanations.mjs'

const book=workbooks()
const legacy=practiceUnits()
const units=workbookPracticeUnits(book)
const notes=workbookExplanations(book)

test('L25-01 prior 90 fixtures have unchanged identities, digests, prompts and permissions',()=>{
  assert.equal(legacy.length,90)
  assert.equal(createHash('sha256').update(JSON.stringify(legacy)).digest('hex'),
    '407b704a785ed0b5b050c82c8654b62598562a9b06be693b7d491d1de4591199')
  assert.equal(book.provenance.allowsLearning,false)
  assert.equal(book.provenance.licenseCode,'PENDING-REVIEW')
  const all=[...legacy,...units]
  assert.equal(new Set(all.map(row=>row.contentCode)).size,all.length)
  assert.equal(new Set(all.map(row=>row.content.readingArticle.articleId)).size,all.length)
  const ids=all.flatMap(row=>row.content.gradableQuestions.map(q=>q.itemId))
  assert.equal(new Set(ids).size,ids.length)
  assert.equal(units.length,book.units.length)
  assert.throws(()=>workbookPracticeUnits({...book,provenance:{...book.provenance,allowsLearning:true}}))
})

test('L25-01 every new primary owns its distinct pair of variants and complete bilingual evidence',()=>{
  for (const [i,unit] of units.entries()) {
    const {contentCode,content}=unit
    const source=book.units[i]
    assert.match(contentCode,/^lab\.practice\.workbook\.[abc][12]\.\d+$/)
    assert.equal(content.licenseCode,'LOCAL-TEST-ONLY')
    assert.equal(content.authorizationEvidenceRef,'local-test-only:synthetic:'+content.contentHash)
    assert.equal(content.targetLevel,source.level)
    assert.equal(content.items.length,3+source.article.reading.length/3)
    assert.equal(content.gradableQuestions.length,content.items.length*3)
    assert.deepEqual(content.items.flatMap(row=>row.definition.questionIds),content.gradableQuestions.map(q=>q.itemId))
    assert.equal(notes[i].contentCode,contentCode)
    assert.equal(notes[i].items.length,content.gradableQuestions.length)
    const original=[...source.grammar.questions,...source.article.reading]
    for(const [j,q] of content.gradableQuestions.entries()) {
      const note=notes[i].items[j]
      const o=original[j]
      const correct=q.options.find(v=>v.optionId===q.answerRule.correctOption)
      assert.equal(note.itemId,q.itemId)
      assert.equal(note.answerOptionId,correct.optionId)
      assert.equal(note.explanation['zh-CN'],o.explanation)
      assert.equal(q.stem.endsWith(o.stem),true)
      const pieces=q.stem.split('___')
      const answers=pieces.length>2?correct.label.split(', '):[correct.label]
      const expected=o.evidenceBlockId?source.article.blocks.find(b=>b.blockId===o.evidenceBlockId).text:
        pieces.length===1?q.stem+' — '+correct.label:
        pieces.slice(1).reduce((s,p,k)=>s+(answers[k]??answers[0])+p,pieces[0])
      assert.equal(note.explanation['en-US'],expected)
      if(o.evidenceBlockId)assert.ok(q.stem.includes(expected))
      assert.deepEqual(new Set(o.variantIds),new Set(original.filter((p,k)=>k!==j&&p.skill===o.skill).map(p=>p.id)))
    }
  }
})

test('L29 workbook English renders each blank and preserves quoted options literally',()=>{
  const actual=new Map(notes.flatMap(unit=>unit.items.map(row=>[row.itemId,row.explanation['en-US']])))
  assert.equal(actual.get(66012109),'Leo is good at tennis but afraid of fast serves.')
  assert.equal(actual.get(66023508),'Which verb fits both gaps? “Anyone who is late is expected to call.”')
  assert.equal(actual.get(66042208),'At present, the number of entries is low, but a number of judges are optimistic.')
  assert.equal(actual.get(66020306),'Which sentence needs a word in the gap? — The man ___ called you is here.')
  assert.throws(()=>completeWorkbookStem('They ___ me ___ go.','let'))
})
