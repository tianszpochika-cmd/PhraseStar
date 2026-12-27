import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { advancedDrafts, advancedSources, buildAdvanced } from '../../scripts/content/advanced-curriculum.mjs';
import { buildCurriculum, buildOwnerDrafts } from '../../scripts/content/local-curriculum.mjs';
import { canonicalLikeContentService } from '../../scripts/content/prepare-phase1-english-units.mjs';

const { curriculum, drafts } = advancedDrafts();
const answer = item => item.options.find(option => option.optionId === item.answerRule.correctOption).label;
const old = buildCurriculum();

test('L13-02 / R1-043: two independent bilingual examples per new term and three distinct authored prompts', () => {
  const terms = curriculum.lessons.flatMap(unit => unit.words);
  const previous = new Set(old.lessons.flatMap(unit => unit.words.map(w => w.headword)));
  assert.equal(terms.length, 15);
  assert(terms.every(word => !previous.has(word.headword)));
  assert.equal(new Set(terms.flatMap(w => w.examples.map(pair => pair.en))).size, 30);
  assert.equal(new Set(terms.flatMap(w => w.examples.map(pair => pair.cn))).size, 30);
  for (const unit of curriculum.lessons) {
    const questions = [...unit.words.flatMap(word => word.questions), ...unit.grammar.questions, ...unit.article.reading];
    assert.equal(questions.length, 24);
    for (const item of questions) {
      assert.equal(item.variantIds.length, 2);
      assert.equal(new Set([item.id, ...item.variantIds]).size, 3);
      for (const id of item.variantIds) {
        const variant = questions.find(other => other.id === id);
        assert.equal(variant.skill, item.skill);
        assert(variant.variantIds.includes(item.id));
        assert.notEqual(variant.stem, item.stem);
      }
    }
  }
  assert.deepEqual(curriculum.lessons.flatMap(u => u.grammar.questions.map(answer)), [
    'had heard', 'have arranged', 'have taken',
    'did we see', 'can we make', 'did they learn',
    'to have been inserted', 'to have been damaged', 'to have been photographed',
  ]);
});

test('L13-03 / R1-051: reading answers and paragraph evidence survive option permutation', () => {
  const expected = [
    ['Noon on Friday', 'The manager alone', 'The wait before a place is offered again',
      "Cancelling in time protected the students' money.",
      'Getting the messages to someone who could act', 'The possibility that neither place would have been taken'],
    ['To people as they boarded', 'The times when evening shifts ended', 'Through employers',
      'The survey was not confined to one weekday.', 'Those unable to travel would still be absent.',
      'Use the original evidence within its limits and seek complementary data.'],
    ['An unusually elegant stove', 'The trimming of intact leaves', 'As a dated quotation',
      'An absence of text is treated as an unusually precise statement.',
      'The edge alone cannot distinguish deliberate removal from accidental loss.',
      'Its value as evidence shifts from the diarist to her interpreters.'],
  ];
  const ids = new Set(old.lessons.flatMap(unit => [unit.article.articleId, ...unit.article.reading.map(q => q.itemId)]));
  for (const [i, { content, command }] of drafts.readings.entries()) {
    assert.equal(command, 'CREATE_DRAFT');
    assert.equal(content.licenseCode, 'PENDING-REVIEW');
    assert(!ids.has(content.readingArticle.articleId));
    assert.deepEqual(content.gradableQuestions.map(answer), expected[i]);
    const blocks = ['block-1', 'block-2', 'block-3'];
    assert.deepEqual(content.gradableQuestions.map(q => q.evidenceBlockId), [...blocks, ...blocks]);
    assert.doesNotMatch(JSON.stringify(content.readingArticle), /answerRule|explanation|correctOption/);
    for (const q of content.gradableQuestions) {
      assert(!ids.has(q.itemId));
      ids.add(q.itemId);
    }
    const { contentHash, title, contentType, sourceCode, licenseCode, ...input } = content;
    assert.equal(contentHash, createHash('sha256').update(canonicalLikeContentService(input)).digest('hex'));
  }
});

test('L13-03 / R1-025: the new papers are calibrated separately and never score missing audio', () => {
  assert.deepEqual(curriculum.placement.map(p => p.level), ['B2','C1','C2']);
  for (const form of curriculum.placement) {
    assert.equal(form.calibration, 'PENDING');
    assert.equal(form.feedback, 'AFTER_COMPLETION');
    assert.equal(form.questions.filter(q => q.status === 'DRAFT').length, 8);
    const listening = form.questions.filter(q => q.dimension === 'LISTENING');
    assert.equal(listening.length, 2);
    assert(listening.every(q => q.transcript && q.status === 'UNMEASURED' && q.audioAssetId === null));
    assert(form.questions.every(q => q.explanation['zh-CN'] && q.explanation['en-US']));
  }
  assert.deepEqual(curriculum.placement.flatMap(p => p.questions.filter(q => q.dimension === 'BASIC_GRAMMAR').map(answer)), [
    'whose', 'could have caught', 'will have completed', 'did the office release', 'be assessed', 'would have held',
    'to have been altered', 'as', 'than',
  ]);
});

test('L13-04: original practice contains separate, unscored productive tasks and evidence', () => {
  assert.deepEqual(curriculum.exam.map(p => p.exam), ['CET4','CET6']);
  assert.deepEqual(curriculum.exam.flatMap(p => p.questions.map(answer)), [
    'reserve', 'cover', 'detect', 'Nevertheless', 'For that reason', 'For example',
  ]);
  for (const task of curriculum.exam) {
    assert.equal(task.feedback, 'SELF_CHECK_NO_SCORE');
    assert.equal(task.translation.length, 2);
    assert(task.reference.split(/\s+/u).length >= 100);
  }
  assert.equal(curriculum.lessons.filter(unit => unit.dialogue.length === 3 && unit.reference).length, 3);
});

test('L13-02 / R1-070: separate draft pack preserves old ordering and no publishing grants', () => {
  assert.equal(old.lessons.length, 90);
  assert.equal(buildOwnerDrafts().readings.length, 90);
  assert.equal(curriculum.provenance.allowsLearning, false);
  assert.equal(curriculum.provenance.reviewer, null);
  assert.equal(drafts.batches.length, 1);
  assert.equal(drafts.batches[0].items.length, 72);
  assert(drafts.batches.every(b => b.dryRun && b.items.every(row => (row.item ?? row.lexeme).licenseCode === 'PENDING-REVIEW')));
  assert.equal(drafts.batches[0].items.filter(row => row.lexeme?.senses[0].examples.length === 2).length, 15);
  // "A lacuna in the transcript" is a vocabulary example. Reject transport fields by key.
  const inspect = object => {
    if (!object || typeof object !== 'object') return;
    for (const [key, value] of Object.entries(object)) {
      assert.doesNotMatch(key, /publication|authorizationEvidenceRef|actorId|tenantId|gradingOverride|reviewerId|transcript/i);
      inspect(value);
    }
  };
  inspect(drafts);
  assert.doesNotMatch(JSON.stringify(drafts), /local\.placement\./);
  assert.deepEqual(advancedDrafts().drafts, drafts);
});

test('L13-02…04: reject missing translation, repeated term, malformed evidence, injected approval and ambiguous duplicate options', () => {
  for (const mutate of [
    src => { src.lessons[0].usage.deposit[0][1] = ''; },
    src => { src.lessons[0].words[0][0] = 'office'; },
    src => { src.lessons[1].words[0][5] = 3; },
    src => { src.lessons[2].articleId = src.lessons[1].articleId; },
    src => { src.lessons[0].inference.pop(); },
    src => { src.placement[0].reviewer = 'forged'; },
    src => { src.exam[0].variants[0][1] = src.exam[0].variants[0][2].toUpperCase(); },
    src => { src.lessons[0].blocks[0][0] = 'Too short.'; src.lessons[0].blocks[1][0] = 'Nothing else.'; },
  ]) {
    const source = advancedSources();
    mutate(source);
    assert.throws(() => buildAdvanced(source));
  }
});
