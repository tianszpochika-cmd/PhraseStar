import assert from 'node:assert/strict'
import test from 'node:test'
import { buildExtensions,blindPackage,cetSources,checkBlind } from './cet-extension-drafts.mjs'

test('L13-04 monitors long reading evidence, skill-equivalent variants and unmeasured audio',()=>{
  const papers=buildExtensions()
  assert.equal(papers.length,2)
  const all=papers.flatMap(paper=>paper.questions)
  assert.equal(all.length,54)
  assert.deepEqual(new Set(all.map(task=>task.answerRule.correctOption)),new Set(['a','b','c']))
  for(const paper of papers){
    assert.equal(paper.questions.length,27)
    assert.equal(paper.questions.filter(row=>row.status==='UNMEASURED').length,6)
    assert.ok(paper.listening.every(clip=>clip.audioAssetId===null && clip.status==='UNMEASURED'))
    assert.equal(paper.provenance.allowsLearning,false)
    assert.equal(paper.provenance.review,'PENDING')
    assert.equal(paper.feedback,'SELF_CHECK_NO_SCORE')
    assert.equal(paper.translation.references.length,2)
    const reading=paper.questions.filter(q=>q.passage===4)
    assert.equal(reading.length,9)
    assert.deepEqual([...new Set(reading.flatMap(q=>q.evidenceBlocks))].sort(),
      paper.article.blocks.map((_,index)=>index+1))
    for(const q of paper.questions){
      assert.equal(new Set(q.variantIds).size,2)
      for(const id of q.variantIds) {
        const variant=paper.questions.find(item=>item.id===id)
        assert.ok(variant && variant.skill===q.skill && variant.level===q.level && variant.variantIds.includes(q.id))
        assert.notEqual(variant.stem,q.stem)
      }
    }
  }
})
test('L13-04 blind export has no private references or generated answer keys',()=>{
  const papers=buildExtensions()
  const sheet=blindPackage(papers)
  assert.equal(sheet.passages.length,8)
  assert.equal(sheet.tasks.length,54)
  const privateFields=/"(?:reference|answerRule|correctOption|evidenceBlocks|explanation|variantIds|references|check|skill)"\s*:/
  assert.doesNotMatch(JSON.stringify(sheet),privateFields)
  const answers=papers.flatMap(p=>p.questions).map(q=>q.answerRule.correctOption).join('')
  const receipt={revision:sheet.revision,answers}
  assert.deepEqual(checkBlind(receipt,papers).disagreements,[])
  assert.throws(()=>checkBlind({...receipt,revision:'old'},papers))
  assert.throws(()=>checkBlind({...receipt,answers:answers+'a'},papers))
})
test('L13-04 rejects invalid citations, copied alternatives, invented authorization and missing exercise types',()=>{
  for(const change of [
    p=>p.provenance.allowsLearning=true,p=>p.provenance.authorizationEvidenceRef='unsupported',
    p=>p.listening[0].status='DRAFT',p=>p.listening[1].audioAssetId=42,
    p=>p.groups['reading.detail'][0][6]=[55],p=>p.groups['reading.detail'].pop(),
    p=>p.groups['reading.detail'][0][2]=p.groups['reading.detail'][0][1],
    p=>p.groups['correction.agreement'][0][0]='No identifiable segment.',
    p=>p.writing.reference='Too short.',p=>p.translation.references.pop()
  ]) {
    const inputs=cetSources()
    change(inputs[0])
    assert.throws(()=>buildExtensions(inputs))
  }
})
