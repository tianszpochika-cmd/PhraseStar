import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import '../../scripts/dev/register-typescript.mjs';
import { compilePilot,pilotDrafts,pilotSource } from '../../scripts/content/lexical-pilot.mjs';
import { blindFile,reviewAnswers } from '../../scripts/content/lexical-review.mjs';
const {parseReview}=await import('../../apps/admin-web/src/domain/local-curriculum.ts');
const pilot=compilePilot();
const answer=q=>q.options.find(o=>o.optionId===q.answerRule.correctOption).label;

test('L13 two distinct contextual examples, human-readable Chinese disambiguation and bidirectional variants',()=>{
  const terms=pilot.lessons.flatMap(l=>l.words);
  assert.equal(terms.length,24);
  assert.equal(new Set(terms.map(w=>w.headword)).size,24);
  assert.equal(new Set(terms.flatMap(w=>w.examples.map(example=>example.en))).size,48);
  assert.equal(new Set(terms.flatMap(w=>w.examples.map(example=>example.cn))).size,48);
  for (const word of terms) {
    const [sense,...contexts]=word.questions;
    assert.equal(contexts.length,2);
    assert.equal(sense.variantIds.length,2);
    for (const [index,q] of contexts.entries()) {
      const example=word.examples[index];
      assert.equal(answer(q),word.headword);
      assert(q.stem.endsWith('（'+example.cn+'）'));
      assert.equal(q.stem.split('（')[0].replace('___',answer(q)).toLowerCase(),example.en.toLowerCase());
      assert(q.variantIds.includes(sense.id));
      assert(!q.variantIds.includes(q.id));
    }
  }
});

test('L13 solve the reading and grammar set from the intended meaning, independently of choice position',()=>{
  assert.deepEqual(pilot.lessons.flatMap(l=>l.grammar.questions.map(answer)),[
    'some','any','any','arrives','get','is','to save','to leave','to buy','using','to replace','missing',
    'appear','would close','remain',
  ]);
  const evidence=pilot.lessons.flatMap(l=>l.article.reading.map(answer));
  assert.equal(evidence.length,30);
  assert.deepEqual(evidence.filter((_,i)=>i%6===0),[
    'The phone','The new neighbors','In the evening','Above a shop','An hour before printing',
  ]);
  assert.deepEqual(evidence.filter((_,i)=>i%6===5),[
    'The writer writes a note.','It must be washed.','The guide has already cut waiting times.',
    'Someone who has a shirt but no sewing kit','An inspection needed for that estimate had not yet taken place.',
  ]);
  for(const unit of pilot.lessons) assert.deepEqual(unit.article.reading.map(q=>q.evidenceBlockId),
    ['block-1','block-2','block-3','block-1','block-2','block-3']);
  assert.deepEqual(pilot.placement.flatMap(form=>form.questions.filter(q=>q.dimension==='BASIC_GRAMMAR').map(answer)),
    ['any','arrives','to press','fall']);
});

test('L13 editor preview works within original A1–B1 limits. Full pack holds B2 separately',()=>{
  const pack=pilotDrafts();
  assert.deepEqual(pack.drafts.batches.map(batch=>batch.items.length),[100,16]);
  assert(pack.drafts.batches.every(batch=>batch.dryRun));
  assert(pack.drafts.readings.every(row=>row.command==='CREATE_DRAFT' && row.content.licenseCode==='PENDING-REVIEW'));
  assert.equal(pack.curriculum.lessons.length,5);
  assert.equal(pack.curriculum.placement.flatMap(form=>form.questions).filter(q=>q.status==='UNMEASURED').length,4);
  assert.equal(pack.curriculum.provenance.allowsLearning,false);
  const preview=parseReview(JSON.stringify(pilotDrafts(undefined,{preview:true})));
  assert.equal(preview.count,4);
  assert.equal(preview.questions,111);
});

test('L13 independent work sheet omits original keys and rejects incomplete or stale submissions',()=>{
  const {tasks,revision}=blindFile();
  assert.equal(tasks.length,48);
  assert.doesNotMatch(JSON.stringify(tasks),/answerRule|correctOption|explanation|wordId|headword|sourceCode/);
  assert(tasks.every(q=>q.stem.includes('___') && /（\p{Script=Han}/u.test(q.stem)));
  assert.throws(()=>reviewAnswers('changed','a'.repeat(tasks.length)));
  assert.throws(()=>reviewAnswers(revision,'a'));
  const wrong=reviewAnswers(revision,'a'.repeat(tasks.length));
  assert(wrong.differences.length>0);
  assert.equal(wrong.allowsLearning,false);
});

test('L13 validation blocks metadata and broken bilingual or repeated material',()=>{
  for (const edit of [
    x=>{x.words.shoe[2][0][1]='';},
    x=>{x.words.shoe[2][0][1]='please keep the 鞋';},
    x=>{x.words.drink[2][1][0]='He drinks water.';},
    x=>{x.words.read=x.words.milk;},
    x=>{x.words.ready[2][0]=x.words.ready[2][1];},
    x=>{x.lessons[0].articleId=x.lessons[1].articleId;},
    x=>{x.lessons[1].terms.invite=3;},
  ]) {
    const data=pilotSource(); edit(data); assert.throws(()=>compilePilot(data));
  }
  const source=readFileSync(new URL('../../content/curriculum/tracks/lexical-pilot.json',import.meta.url),'utf8');
  assert.doesNotMatch(source,/authorizationEvidenceRef|approvalId|publishedAt/);
});
