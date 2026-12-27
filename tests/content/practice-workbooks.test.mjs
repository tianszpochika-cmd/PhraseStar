import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {canonicalLikeContentService} from '../../scripts/content/prepare-phase1-english-units.mjs'
import {workbooks,sources,drafts,blind,grade} from '../../scripts/content/practice-workbooks.mjs'

const pack=workbooks()
test('L23 independent reading drafts retain paragraph support and assessment-only answer keys',()=>{
  const {batches,readings,placement}=drafts(pack)
  assert(pack.units.length>0)
  assert.equal(pack.provenance.allowsLearning,false)
  assert.equal(placement.length,pack.units.length)
  for(const batch of batches) {
    assert(batch.dryRun && batch.items.length>0 && batch.items.length<=100)
    for(const {item} of batch.items) {
      assert.equal(item.licenseCode,'PENDING-REVIEW')
      assert(['GRAMMAR_POINT','EXERCISE'].includes(item.kind))
    }
  }
  assert.equal(readings.length,pack.units.length)
  for (const draft of readings) {
    assert.equal(draft.command,'CREATE_DRAFT')
    const {content}=draft
    const material=Object.fromEntries(['summary','contentLocale','targetLevel','items','readingArticle','gradableQuestions'].map(k=>[k,content[k]]))
    assert.equal(content.contentHash,createHash('sha256').update(canonicalLikeContentService(material)).digest('hex'))
    for (const q of content.gradableQuestions) {
      assert.match(q.evidenceBlockId,/^block-[123]$/)
      assert(q.options.some(o=>o.optionId===q.answerRule.correctOption))
    }
  }
  const skills=new Set()
  const ids=new Set()
  for(const unit of pack.units) {
    assert.equal(unit.grammar.questions.length,9)
    for(const row of [...unit.grammar.questions,...unit.article.reading]) {
      assert(!ids.has(row.id))
      ids.add(row.id)
      skills.add(row.skill)
      const pool=[...unit.grammar.questions,...unit.article.reading].filter(q=>q.skill===row.skill)
      assert.deepEqual(row.variantIds,pool.filter(q=>q.id!==row.id).map(q=>q.id))
      assert.equal(row.variantIds.length,2)
    }
  }
  assert.equal(ids.size,skills.size*3)
})

test('L23 review material hides answers, changes invalidate receipts, wrong answers cannot count as reviewed',()=>{
  const exam=blind(pack,'a1-01')
  assert.doesNotMatch(JSON.stringify(exam),/answerRule|correctOption|explanation|variantIds|evidenceBlockId/)
  assert.equal(exam.tasks.length,39)
  assert.throws(()=>grade(pack,'a1-01',{revision:'previous',answers:'a'.repeat(39)}))
  assert.throws(()=>grade(pack,'a1-01',{revision:exam.revision,answers:'a'}))
  assert(grade(pack,'a1-01',{revision:exam.revision,answers:'a'.repeat(39)}).wrong.length>0)
})
test('L23 duplicates, invented approvals, malformed paragraphs and missing variants fail validation',()=>{
  for(const mutate of [
    row=>{row[1].blocks[0]=row[0].blocks[2]},
    row=>{row[1].grammar[3].pop()},
    row=>{row[0].review='approved'},
    row=>{row[0].blocks[2][1]=''},
    row=>{row[0].reading[0][2]=row[0].reading[0][1]},
    row=>{row[0].placement[0]='LISTENING'},
    row=>{row[1].placement[1]=row[0].placement[1]},
  ]) {
    const items=sources().filter(u=>u.file==='a1-01')
    mutate(items)
    assert.throws(()=>workbooks(items))
  }
})
