import assert from 'node:assert/strict';
import test from 'node:test';
import '../../scripts/dev/register-typescript.mjs';
import { compilePilot,pilotDrafts,pilotSource } from '../../scripts/content/lexical-pilot.mjs';
import { blindFile,reviewAnswers } from '../../scripts/content/lexical-review.mjs';
import { coverage } from '../../scripts/content/lexical-coverage.mjs';
const {parseReview}=await import('../../apps/admin-web/src/domain/local-curriculum.ts');
const queue='frequent-02';
const book=compilePilot(pilotSource(queue));
const answer=q=>q.options.find(o=>o.optionId===q.answerRule.correctOption).label;

test('L13 second intake includes 45 distinct targets and 90 original bilingual clozes',()=>{
  const words=book.lessons.flatMap(l=>l.words);
  const contexts=words.flatMap(w=>w.questions.slice(1));
  assert.equal(new Set(words.map(w=>w.headword)).size,45);
  assert.equal(new Set(contexts.map(q=>q.stem)).size,90);
  for(const w of words) for(const [i,q] of w.questions.slice(1).entries()) {
    const pair=w.examples[i];
    assert.equal(answer(q),w.headword);
    assert.equal(q.stem.split('___').length,2);
    assert.equal(q.stem.replace('___',w.headword).toLowerCase(),(pair.en+'（'+pair.cn+'）').toLowerCase());
    assert.equal(q.variantIds.length,2);
  }
  assert.equal(book.provenance.model,'GPT-6 (Codex)');
  assert.equal(book.provenance.allowsLearning,false);
  assert.equal(book.provenance.licenseCode,'PENDING-REVIEW');
  assert.deepEqual(book.placement.map(p=>p.level),['A1','A2','B1','B2','C1']);
});

test('L13 owner and editor drafts keep grade and audio restrictions',()=>{
  const pack=pilotDrafts(pilotSource(queue));
  assert.deepEqual(pack.drafts.batches.map(b=>b.items.length),[100,100,40]);
  assert(pack.drafts.batches.every(b=>b.dryRun));
  assert.equal(pack.drafts.readings.length,15);
  assert.equal(pack.curriculum.placement.flatMap(p=>p.questions).filter(q=>q.status==='UNMEASURED').length,5);
  const head=pilotDrafts(pilotSource(queue),{preview:true});
  const preview=parseReview(JSON.stringify(head));
  assert.equal(preview.count,12);
  assert.equal(preview.questions,234);
  for (const unit of pack.curriculum.lessons) {
    assert.deepEqual(unit.article.reading.map(q=>q.evidenceBlockId),['block-1','block-2','block-3','block-1','block-2','block-3']);
    for (const q of unit.grammar.questions) {
      assert.equal(q.stem.replace('___',answer(q)),q.model);
      assert.notEqual(q.model,q.incorrectExample);
    }
  }
});

test('L13 separate blind course sheet contains only questions, non-audio choices and necessary passages',()=>{
  const cloze=blindFile(queue);
  const course=blindFile(queue,'course');
  assert.equal(course.tasks.length,205);
  assert.equal(course.passages.length,15);
  assert.equal(course.tasks.filter(q=>q.passage!==undefined).length,90);
  assert.equal(cloze.tasks.length,90);
  for(const raw of [cloze,course]) assert.doesNotMatch(JSON.stringify(raw),
    /answerRule|correctOption|explanation|headword|sourceCode|audioAssetId|transcript|itemId|evidenceBlockId/);
  assert.throws(()=>reviewAnswers(course.revision,'a'.repeat(90),queue),'wrong scope cannot be graded');
  assert.throws(()=>reviewAnswers(cloze.revision,'a'.repeat(90)));
  const result=reviewAnswers(course.revision,'a'.repeat(205),queue,'course');
  assert(result.differences.length && !result.allowsLearning);
  assert.throws(()=>blindFile(queue,'audio'));
});

test('L13 duplicate guard spans pilot, active local materials and new queue',()=>{
  const first=pilotSource();
  for (const edit of [
    draft=>{draft.name='../pilot';},
    draft=>{draft.lessons[0].title=first.lessons[0].title;},
    draft=>{draft.lessons[1].grammar.topic=first.lessons[0].grammar.topic;},
    draft=>{draft.lessons[1].questions[0][0]=first.lessons[0].questions[0][0];},
    draft=>{draft.lessons[2].grammar.examples[1][0]='Two blanks ___ and ___';},
    draft=>{draft.lessons[2].blocks[1][1]=first.lessons[0].blocks[0][1];},
    draft=>{draft.words.bed[2][1][1]=first.words.shoe[2][0][1];},
    draft=>{draft.placement[2].level='A2';},
  ]) {
    const draft=pilotSource(queue);
    edit(draft); assert.throws(()=>compilePilot(draft));
  }
  assert.throws(()=>pilotSource('../../outside'));
});

test('L13 aggregate metrics exclude model cache files, repeated examples and unmeasured audio from text counts',()=>{
  const {byLevel,bySource,total,gap,targets,allowsLearning}=coverage();
  assert(!allowsLearning);
  assert.equal(bySource.everyday.headwords,450);
  assert.equal(bySource.everyday.examples,0);
  assert.equal(bySource[queue].examples,90);
  assert.equal(total.placement,total.placementText+total.unmeasuredAudio);
  assert.equal(total.withTwoLinkedVariants,total.practice);
  for(const key of Object.keys(targets)){
    assert.equal(total[key]+gap[key],targets[key]);
    assert.equal(Object.values(byLevel).reduce((n,current)=>n+current[key],0),total[key]);
  }
});

test('L13 upper lessons add six contexts per grammar pattern, with evidence and no unsupported editor preview',()=>{
  const input=pilotSource('upper-03');
  const pack=pilotDrafts(input);
  assert.deepEqual(pack.curriculum.placement.map(p=>p.level),['C1','C2']);
  assert.equal(pack.curriculum.lessons.length,6);
  assert.deepEqual(pack.drafts.batches.map(batch=>batch.items.length),[100,14]);
  assert.equal(blindFile('upper-03').tasks.length,36);
  assert.equal(blindFile('upper-03','course').tasks.length,108);
  assert.throws(()=>pilotDrafts(input,{preview:true}));
  for(const unit of pack.curriculum.lessons){
    assert.equal(unit.grammar.questions.length,6);
    assert.equal(unit.article.reading.length,6);
    for(const q of unit.grammar.questions) {
      assert.equal(q.variantIds.length,5);
      assert.equal(q.model,q.stem.replace('___',answer(q)));
    }
  }
});
