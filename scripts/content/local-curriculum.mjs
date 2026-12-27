// R1-025/043/051/070: compile offline editorial candidates only. No network, DB or publish actions.
// L13: reuse the existing draft and choice formats without changing the original export order.
export { lesson, paper, choice, questionGroup, lexemeOf, exerciseOf, readingDraftOf };
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { canonicalLikeContentService } from './prepare-phase1-english-units.mjs';
import { validateCurriculum, curriculumReport } from './local-curriculum-check.mjs';

const read = name => JSON.parse(readFileSync(new URL('../../content/' + name, import.meta.url), 'utf8'));
const version = 1;
const sourceCode = 'LOCAL-EN-EDITORIAL-V1';
const licenseCode = 'PENDING-REVIEW';
const levels = ['A1', 'A2', 'B1'];
const provenance = {
  sourceCode, licenseCode, status: 'draft', allowsLearning: false, review: 'PENDING',
  origin: 'AI_ASSISTED_ORIGINAL', model: 'GPT-6 (Codex)', prompt_version: 'local-english-1.0.0',
  input: ['docs/04-content/curriculum-framework.md', 'docs/04-content/first-release-content-plan.md'],
  riskFlags: ['LANGUAGE_REVIEW', 'RIGHTS_REVIEW', 'LEVEL_CALIBRATION', 'AUDIO_UNAVAILABLE'],
  media: [], reviewer: null,
};

// Answer position varies reproducibly. Only the offline owner artifact contains answerRule.
function choice(id, stem, choices, explanation) {
  const offset = createHash('sha256').update(id).digest()[0] % choices.length;
  const options = choices.map((_, index) => ({
    optionId: String.fromCharCode(97 + index),
    label: choices[(index - offset + choices.length) % choices.length],
  }));
  return { id, stem, options, answerRule: { correctOption: options[offset].optionId }, explanation };
}

function questionGroup(skill, level, tasks) {
  return tasks.map((item, index) => ({
    ...item, skill, level, version, variantIds: tasks.filter((_, i) => i !== index).map(q => q.id),
  }));
}

function vocabulary(row, block, level, alternatives, id) {
  const [headword, pos, meaningCn, phrase, translation] = row;
  const distractors = alternatives.filter(other => other !== row).slice(0, 2);
  const terms = [row, ...distractors];
  const reason = `${headword} 在这里表示“${meaningCn}”。${phrase} 表示“${translation}”。`;
  const blank = phrase.replace(headword, '___');
  return {
    id, headword, pos, meaningCn, phrase, translation, blockId: block.blockId,
    questions: questionGroup(id, level, [
      choice(id + '.sense', `在短文中，${headword} 是什么意思？`, terms.map(t => t[2]), reason),
      choice(id + '.word', `找出与“${meaningCn}”对应的词。`, terms.map(t => t[0]), reason),
      choice(id + '.phrase', `${blank}（${translation}）`, terms.map(t => t[0]), reason),
    ]),
  };
}

function lesson(data, level, day, prerequisites) {
  const id = 'local.en.' + data.id;
  // Owner identities survive editorial reordering and the addition of new units.
  const articleId = data.articleId;
  const blocks = data.blocks.map(([text, translation], index) => ({
    blockId: 'block-' + (index + 1), text, translation,
  }));
  const words = data.words.map((row, i) => {
    const block = blocks[row[5] - 1];
    if (!block) throw new Error(`${id}.words[${i}].blockId 无对应段落`);
    return vocabulary(row, block, level, data.words, id + '.word.' + (i + 1));
  });
  const reading = questionGroup(id + '.locate-detail', level, data.questions.map(([stem, answer, b, c, explanation], i) => ({
    ...choice(id + '.reading.' + (i + 1), stem, [answer, b, c], explanation),
    itemId: articleId * 100 + i + 1, evidenceBlockId: blocks[i]?.blockId,
  })));
  const grammar = {
    topic: data.grammar.topic, rule: data.grammar.rule, error: data.grammar.error,
    questions: questionGroup(id + '.grammar', level, data.grammar.examples.map(([stem, answer, b, c], i) => ({
      ...choice(id + '.grammar.' + (i + 1), stem, [answer, b, c], data.grammar.rule),
      model: stem.replace('___', answer), incorrectExample: stem.replace('___', b),
      fillIn: { stem, accepted: [answer] },
    }))),
  };
  return {
    id, version, day, level, scene: data.scene, title: data.title, status: 'draft', prerequisites,
    goal: data.goal, production: data.production, words, grammar, article: { articleId, blocks, reading },
    skillTags: ['vocabulary', 'grammar', 'reading'],
    steps: [
      { type: 'goal', text: data.goal }, { type: 'vocabulary', wordIds: words.map(word => word.id) },
      { type: 'grammar', skill: id + '.grammar' }, { type: 'reading', articleId },
      { type: 'production', text: data.production, feedbackMode: 'SELF_CHECK_NO_SCORE' },
      { type: 'review', source: 'learning-service' },
    ],
  };
}

function paper(data) {
  const code = 'local.placement.' + data.level.toLowerCase();
  const questions = [];
  for (const [dimension, source] of [
    ['VOCABULARY', data.vocabulary], ['BASIC_GRAMMAR', data.grammar],
    ['READING', data.reading], ['LISTENING', data.listening],
  ]) {
    for (const row of source) {
      const listening = dimension === 'LISTENING';
      const [stem, answer, b, c, zh, en] = listening ? row.slice(1) : row;
      const id = code + '.' + (questions.length + 1);
      questions.push({
        ...choice(id, stem, [answer, b, c], { 'zh-CN': zh, 'en-US': en }),
        dimension, level: data.level, scoringVersion: 'p1-choice-v1', maxScore: 10,
        ...(listening ? { transcript: row[0], audioAssetId: null, status: 'UNMEASURED' } : { status: 'DRAFT' }),
      });
    }
  }
  return { code, version, level: data.level, questions, feedback: 'AFTER_COMPLETION', calibration: 'PENDING' };
}

export function buildCurriculum() {
  const lessons = [];
  // Export order is append-only. Instruction order belongs to tracks and chapters.
  const previousByLevel = new Map();
  for (const collection of ['everyday', 'everyday-more', 'everyday-extension']) {
    for (const level of levels) {
      const source = read(`curriculum/tracks/${collection}-${level.toLowerCase()}.json`);
      for (const data of source) {
        const previous = previousByLevel.get(level);
        const unit = lesson(data, level, lessons.length + 1, previous ? [previous] : []);
        lessons.push(unit);
        previousByLevel.set(level, unit.id);
      }
    }
  }
  // These are editorial tracks. DAILY_ENGLISH is not a valid learner-service goalCode.
  const tracks = [
    { goal: 'ZERO_BASIS', ownerGoal: 'ZERO_BASIS', levels: ['A1'], next: 'DAILY_ENGLISH' },
    { goal: 'DAILY_ENGLISH', ownerGoal: null, levels, next: null },
    { goal: 'CET4', ownerGoal: 'CET_4_6', levels: [], target: 'B1', reason: 'EXAM_BANK_PENDING' },
    { goal: 'CET6', ownerGoal: 'CET_4_6', levels: [], target: 'B2', reason: 'EXAM_BANK_PENDING' },
  ].map(track => {
    const chapters = track.levels.map(level => ({
      id: track.goal + '.' + level, level, version,
      lessons: lessons.filter(u => u.level === level).map(u => ({ id: u.id, version: u.version })),
    }));
    return { ...track, chapters, lessonIds: chapters.flatMap(ch => ch.lessons.map(l => l.id)) };
  });
  return validateCurriculum({
    version, provenance: structuredClone(provenance), tracks, lessons,
    placement: read('assessments/local-placement-candidates.json').map(paper),
  });
}

function lexemeOf(unit, word) {
  const example = unit.article.blocks.find(block => block.blockId === word.blockId);
  return {
    headword: word.headword, pos: [word.pos], language: 'en-US', cefr: unit.level,
    senses: [{ pos: word.pos, meaningCn: word.meaningCn, examples: [
      { en: example.text, cn: example.translation, source: unit.id + '.' + word.blockId },
    ] }],
    collocations: [{ text: word.phrase, meaningCn: word.translation }], tags: [unit.id, unit.scene],
    sourceCode, licenseCode,
  };
}

function exerciseOf(q) {
  return {
    kind: 'EXERCISE', stem: q.stem, sourceCode, licenseCode,
    fields: {
      options: q.options.map(o => o.label), answerIndex: q.options.findIndex(o => o.optionId === q.answerRule.correctOption),
      explanation: q.explanation, cefr: q.level, skill: q.skill, authoringId: q.id, variantIds: q.variantIds,
    },
  };
}

function readingDraftOf(unit, withReadingEvidence) {
  // Closed schemas: keep explanations in the private review artifact. The original 90
  // CREATE_DRAFT receipts predate evidenceBlockId and must remain byte-for-byte replayable.
  const payload = {
    summary: unit.goal, contentLocale: 'en-US', targetLevel: unit.level,
    items: [{
      itemCode: unit.id + '.intro', itemType: 'SENTENCE', displayOrder: 1,
      stimulusRef: 'text:' + unit.id, definition: { phase: 'GOAL', skill: 'READING' }, displayText: unit.goal,
    }],
    readingArticle: {
      articleId: unit.article.articleId, blocks: unit.article.blocks.map(({ text, translation }) => ({ text, translation })),
    },
    gradableQuestions: unit.article.reading.map(({ itemId, stem, options, answerRule, evidenceBlockId }) => ({
      itemId, stem, options: options.map(({ optionId, label }) => ({ optionId, label })),
      answerRule: { correctOption: answerRule.correctOption },
      ...(withReadingEvidence ? { evidenceBlockId } : {}),
    })),
  };
  return {
    command: 'CREATE_DRAFT', contentCode: unit.id, expectedStateVersion: 0,
    content: {
      ...payload, contentType: 'COURSE_UNIT', title: unit.title, sourceCode, licenseCode,
      // Input fingerprint only. The service adds its own private seal when storing a version.
      contentHash: createHash('sha256').update(canonicalLikeContentService(payload)).digest('hex'),
    },
  };
}

export function buildOwnerDrafts(curriculum = buildCurriculum(), { withReadingEvidence = false } = {}) {
  if (typeof withReadingEvidence !== 'boolean') throw new Error('withReadingEvidence must be a boolean');
  validateCurriculum(curriculum);
  const entries = [];
  for (const unit of curriculum.lessons) {
    const contentCode = 'VOCAB-PHASE1';
    for (const word of unit.words) entries.push({ contentCode, lexeme: lexemeOf(unit, word) });
    entries.push({ contentCode, item: {
      kind: 'GRAMMAR_POINT', stem: unit.grammar.topic, sourceCode, licenseCode,
      fields: { rule: unit.grammar.rule, commonError: unit.grammar.error, cefr: unit.level, lesson: unit.id },
    } });
    for (const q of [...unit.words.flatMap(word => word.questions), ...unit.grammar.questions]) {
      entries.push({ contentCode, item: exerciseOf(q) });
    }
  }
  const batches = [];
  for (let i = 0; i < entries.length; i += 100) batches.push({ dryRun: true, items: entries.slice(i, i + 100) });
  return { batches, readings: curriculum.lessons.map(unit => readingDraftOf(unit, withReadingEvidence)) };
}

function main(args) {
  const curriculum = buildCurriculum();
  const withReadingEvidence = args.at(-1) === '--with-reading-evidence';
  const drafts = buildOwnerDrafts(curriculum, { withReadingEvidence });
  if (args.length) {
    if (args.length !== (withReadingEvidence ? 3 : 2) || args[0] !== '--export-review' || !args[1].endsWith('.json')) {
      throw new Error('只支持 --export-review <新建的审核文件.json> [--with-reading-evidence]。不发送、导入或发布。');
    }
    writeFileSync(args[1], JSON.stringify({ curriculum, drafts }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  console.log(JSON.stringify({ ...curriculumReport(curriculum), dryRunBatches: drafts.batches.length }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
