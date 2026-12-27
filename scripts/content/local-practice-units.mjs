// Independent copies for a loopback-only synthetic publication exercise. Never alter editorial drafts.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { buildCurriculum } from './local-curriculum.mjs';
import { canonicalLikeContentService } from './prepare-phase1-english-units.mjs';

export const localSource = 'LOCAL-SYNTHETIC-COURSE-V1';
export const localLicense = 'LOCAL-TEST-ONLY';
export function practiceUnits() {
  return compile(buildCurriculum().lessons, false);
}

// Workbook groups are separate from the fixed five-word, seven-skill outline.
// The offline compiler has no right to publish. The publisher verifies receipts.
export function workbookPracticeUnits(workbook) {
  assert.equal(workbook.provenance.allowsLearning,false);
  assert.equal(workbook.provenance.licenseCode,'PENDING-REVIEW');
  return compile(workbook.units.map(unit=>{
    assert.equal(unit.status,'draft');
    assert.match(unit.id,/^local\.en\.practice\.[abc][12]\.[1-9][0-9]?$/);
    assert.equal(unit.grammar.questions.length,9);
    assert.ok([3,6].includes(unit.article.reading.length));
    return {...unit,words:[],day:unit.article.articleId-460000+100};
  }), true);
}

function groupsOfThree(skill,questions) {
  assert.equal(questions.length%3,0);
  return Array.from({length:questions.length/3},(_,i)=>[skill,questions.slice(3*i,3*i+3)]);
}

function compile(lessons,workbook) {
  const ids = new Set();
  return lessons.map(unit => {
    const articleId = unit.article.articleId + 200000;
    const code = workbook ? unit.id.replace(/^local\.en\.practice\./,'lab.practice.workbook.')
      : unit.id.replace(/^local\.en\./, 'lab.practice.');
    assert.match(code, /^lab\.practice\.[a-z0-9._-]+$/);
    const groups = [
      ...unit.words.map(w => ['VOCABULARY', w.questions]),
      ...groupsOfThree('BASIC_GRAMMAR',unit.grammar.questions),
      ...groupsOfThree('READING',unit.article.reading),
    ];
    const items = [];
    const gradableQuestions = [];
    const passage = unit.article.blocks.map(b => b.text).join('\n');
    for (const [index, [dimension, questions]] of groups.entries()) {
      assert.equal(questions.length, 3);
      const itemCode = code + '.skill.' + (index + 1);
      const questionIds = [];
      for (const [i, q] of questions.entries()) {
        assert.equal(new Set(q.variantIds).size,2);
        assert.ok(q.variantIds.every(id => questions.some(other => other !== q && other.id === id)));
        const itemId = articleId * 100 + index * 3 + i + 1;
        assert.ok(Number.isSafeInteger(itemId) && !ids.has(itemId));
        ids.add(itemId);
        questionIds.push(itemId);
        // The ordinary single-item practice view needs the passage to answer a reading question.
        const context = dimension === 'READING' || (dimension === 'VOCABULARY' && i === 0);
        const stem = (context ? passage + '\n\n' : '') + q.stem;
        assert.ok(stem.length <= 4096);
        gradableQuestions.push({ itemId, stem, options: q.options, answerRule: q.answerRule,
          ...(q.evidenceBlockId ? {evidenceBlockId: q.evidenceBlockId} : {}) });
      }
      items.push({ itemCode, itemType: dimension === 'BASIC_GRAMMAR' ? 'GRAMMAR' :
        dimension === 'READING' ? 'QUESTION' : 'VOCABULARY',
        displayOrder: index + 1, stimulusRef: 'text:' + code,
        definition: { skill: dimension, lessonOrder: unit.day, questionIds },
        displayText: dimension === 'VOCABULARY' ? unit.words[index].headword :
          dimension === 'READING' ? unit.goal : unit.grammar.topic });
    }
    const payload = {summary: unit.goal, contentLocale: 'en-US', targetLevel: unit.level, items,
      readingArticle: {articleId, blocks: unit.article.blocks.map(({text, translation}) => ({text, translation}))},
      gradableQuestions};
    const contentHash = createHash('sha256').update(canonicalLikeContentService(payload)).digest('hex');
    return {command: 'CREATE_DRAFT', contentCode: code, expectedStateVersion: 0,
      content: {...payload, contentType: 'COURSE_UNIT', title: '【本地合成试学】' + unit.title, contentHash,
        sourceCode: localSource, licenseCode: localLicense, permittedChannels: ['PUBLIC','LEARNER','ASSESSMENT'],
        authorizationEvidenceRef: 'local-test-only:synthetic:' + contentHash, allowsLearning: true,
        releaseNote: 'Synthetic local integration fixture. No production rights or human approval.'}};
  });
}
