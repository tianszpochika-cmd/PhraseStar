// L13-02…04 / R1-025,043,051,070. Private review package; never import or publish here.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildCurriculum, choice, exerciseOf, lesson, lexemeOf, paper, questionGroup, readingDraftOf } from './local-curriculum.mjs';

const levels = ['B2', 'C1', 'C2'];
const ranges = { B2: [110, 160], C1: [150, 210], C2: [180, 260] };
const read = file => JSON.parse(readFileSync(new URL('../../content/' + file, import.meta.url), 'utf8'));
const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
const original = buildCurriculum();

export function advancedSources() {
  return {
    lessons: levels.flatMap(level => read('curriculum/tracks/advanced-' + level.toLowerCase() + '.json')
      .map(row => ({ ...row, level }))),
    placement: read('assessments/advanced-placement-candidates.json'),
    exam: read('assessments/advanced-cet-practice.json'),
  };
}

function text(value, field, max = 512) {
  assert(typeof value === 'string' && value.trim() && value.length <= max
    && !/[\u0000-\u001f<>@]|https?:\/\//iu.test(value), 'Invalid ' + field);
  return value;
}

function pair(row, field) {
  assert.equal(row.length, 2, field);
  assert(/[A-Za-z]/u.test(text(row[0], field)));
  assert(/\p{Script=Han}/u.test(text(row[1], field)));
}

function reserve(set, key) {
  assert(!set.has(key), 'Duplicate editorial identity or material: ' + key);
  set.add(key);
}

function strict(row, fields) {
  assert.deepEqual(Object.keys(row).sort(), fields.split(' ').sort(), 'Unexpected or missing editorial fields');
}

function group(id, level, rows, kind) {
  assert.equal(rows.length, 3, id);
  return questionGroup(id, level, rows.map((row, i) => {
    assert.equal(row.length, 5, id);
    return choice(id + '.' + (kind ? kind[i] : i + 1), row[0], row.slice(1, 4), row[4]);
  }));
}

function checkUnit(row, seen) {
  strict(row, 'id articleId level title scene goal blocks words usage lexical grammar questions inference production reference dialogue');
  assert(levels.includes(row.level) && /^[a-z][a-z-]{1,40}$/.test(row.id));
  assert(Number.isSafeInteger(row.articleId) && row.articleId >= 420101 && row.articleId < 430000);
  for (const field of ['title', 'scene', 'goal', 'production', 'reference']) text(row[field], field);
  reserve(seen.codes, 'local.en.' + row.id);
  reserve(seen.ids, row.articleId);
  assert.equal(row.blocks.length, 3);
  assert.equal(row.words.length, 5);
  assert.equal(row.questions.length, 3);
  for (const block of row.blocks) {
    pair(block, 'reading');
    reserve(seen.passages, normalize(block[0]));
  }
  const count = row.blocks.map(block => block[0]).join(' ').split(/\s+/u).length;
  const [min, max] = ranges[row.level];
  assert(count >= min && count <= max, 'Length outside editorial review band');
  for (const list of [row.lexical, row.usage]) strict(list, row.words.map(w => w[0]).join(' '));
  for (const word of row.words) {
    assert.equal(word.length, 6);
    const [headword, pos, gloss, phrase, translation, index] = word;
    assert(/^[a-z]+$/.test(headword) && ['NOUN', 'VERB', 'ADJ', 'ADV', 'PREP', 'PHRASE'].includes(pos));
    reserve(seen.words, headword);
    for (const value of [gloss, phrase, translation]) text(value, headword);
    const contains = str => normalize(str).split(/[^a-z]+/u).includes(headword);
    assert(Number.isInteger(index) && row.blocks[index-1] && contains(row.blocks[index-1][0]) && contains(phrase),
      'Missing contextual evidence for ' + headword);
    assert.equal(row.usage[headword].length, 2);
    for (const example of row.usage[headword]) {
      pair(example, headword);
      assert(contains(example[0]), 'Missing example headword');
      reserve(seen.passages, normalize(example[0]));
    }
  }
  strict(row.grammar, 'topic rule error examples');
  for (const field of ['topic', 'rule', 'error']) text(row.grammar[field], field);
  reserve(seen.topics, normalize(row.grammar.topic));
  assert.equal(row.grammar.examples.length, 3);
  for (const example of row.grammar.examples) {
    assert(example.length === 4 && example[0].split('___').length === 2);
  }
  for (const question of row.questions) assert.equal(question.length, 5);
  assert(row.dialogue.length >= 3 && new Set(row.dialogue.map(line => line[0])).size >= 2);
  for (const line of row.dialogue) {
    text(line[0], 'speaker');
    pair(line.slice(1), 'dialogue');
  }
}

function validateQuestion(q, seen) {
  reserve(seen.codes, q.id);
  reserve(seen.stems, normalize(text(q.stem, q.id, 2048)));
  const labels = q.options.map(option => normalize(text(option.label, q.id)));
  assert(labels.length === 3 && new Set(labels).size === 3, 'Duplicate option');
  assert.equal(q.options.filter(o => o.optionId === q.answerRule.correctOption).length, 1);
  if (typeof q.explanation === 'string') text(q.explanation, q.id);
  else {
    text(q.explanation['zh-CN'], q.id);
    text(q.explanation['en-US'], q.id);
  }
}

function validateGroup(questions, seen) {
  assert.equal(questions.length, 3);
  for (const q of questions) {
    validateQuestion(q, seen);
    assert.deepEqual(q.variantIds, questions.filter(other => q.id !== other.id).map(other => other.id));
    assert(questions.every(other => other.skill === q.skill && other.level === q.level));
  }
}

export function buildAdvanced(input = advancedSources()) {
  strict(input, 'lessons placement exam');
  const older = original.lessons;
  const seen = {
    words: new Set(older.flatMap(u => u.words.map(w => w.headword))),
    passages: new Set(older.flatMap(u => u.article.blocks.map(b => normalize(b.text)))),
    topics: new Set(older.map(u => normalize(u.grammar.topic))),
    codes: new Set(older.map(u => u.id)),
    ids: new Set(older.flatMap(u => [u.article.articleId, ...u.article.reading.map(q => q.itemId)])),
    stems: new Set(original.placement.flatMap(form => form.questions.map(q => normalize(q.stem)))),
  };
  for (const unit of older) {
    for (const q of [...unit.grammar.questions, ...unit.article.reading, ...unit.words.flatMap(w => w.questions)])
      seen.stems.add(normalize(q.stem));
  }
  const previous = new Map();
  const lessons = input.lessons.map((row, index) => {
    checkUnit(row, seen);
    const before = previous.get(row.level);
    const unit = lesson(row, row.level, index + 1, before ? [before] : []);
    previous.set(row.level, unit.id);
    for (const word of unit.words) {
      word.examples = row.usage[word.headword].map(([en, cn], i) => ({ en, cn, source: word.id + '.example.' + (i+1) }));
      word.questions = group(word.id, row.level, row.lexical[word.headword], ['sense', 'word', 'phrase']);
      validateGroup(word.questions, seen);
    }
    validateGroup(unit.grammar.questions, seen);
    validateGroup(unit.article.reading, seen);
    const inference = group(unit.id + '.infer', row.level, row.inference);
    validateGroup(inference, seen);
    unit.article.reading.push(...inference.map((q, i) => ({
      ...q, itemId: row.articleId * 100 + i + 4, evidenceBlockId: unit.article.blocks[i].blockId,
    })));
    for (const item of unit.article.reading) reserve(seen.ids, item.itemId);
    unit.reference = row.reference;
    unit.dialogue = row.dialogue.map(([speaker, en, cn]) => ({ speaker, en, cn }));
    return unit;
  });
  assert.deepEqual([...previous.keys()], levels);
  assert.deepEqual(input.placement.map(row => row.level), levels);
  const placement = input.placement.map(row => {
    strict(row, 'level vocabulary grammar reading listening');
    for (const [name, size] of Object.entries({ vocabulary: 3, grammar: 3, reading: 2, listening: 2 })) {
      assert.equal(row[name].length, size);
      for (const item of row[name]) {
        assert.equal(item.length, name === 'listening' ? 7 : 6);
        if (name === 'listening') text(item[0], name);
      }
    }
    const form = paper(row);
    for (const question of form.questions) validateQuestion(question, seen);
    return form;
  });
  assert.deepEqual(input.exam.map(row => row.exam), ['CET4', 'CET6']);
  const exam = input.exam.map(row => {
    strict(row, 'code exam focus level brief variants translation writing reference check');
    assert(['B2', 'C1'].includes(row.level));
    for (const field of ['code', 'focus', 'brief', 'writing', 'reference']) text(row[field], field, 2048);
    assert(row.check.length >= 2);
    row.check.forEach(rule => text(rule, 'self-check'));
    pair([...row.translation].reverse(), 'translation');
    const { variants, ...rest } = row;
    const questions = group('local.exam.' + row.code, row.level, variants);
    validateGroup(questions, seen);
    return { ...rest, questions, feedback: 'SELF_CHECK_NO_SCORE' };
  });
  const provenance = { ...structuredClone(original.provenance), prompt_version: 'advanced-english-1.0.0',
    input: ['docs/04-content/curriculum-framework.md', 'docs/04-content/content-qa.md'] };
  return { version: 1, provenance, lessons, placement, exam };
}

export function advancedDrafts(input = advancedSources()) {
  const curriculum = buildAdvanced(input);
  const items = [];
  for (const unit of curriculum.lessons) {
    const contentCode = 'VOCAB-PHASE1';
    for (const word of unit.words) {
      const lexeme = lexemeOf(unit, word);
      lexeme.senses[0].examples = word.examples;
      items.push({ contentCode, lexeme });
    }
    const { sourceCode, licenseCode } = curriculum.provenance;
    items.push({ contentCode, item: { kind: 'GRAMMAR_POINT', stem: unit.grammar.topic, sourceCode, licenseCode,
      fields: { rule: unit.grammar.rule, commonError: unit.grammar.error, cefr: unit.level, lesson: unit.id } } });
    for (const q of [...unit.words.flatMap(w => w.questions), ...unit.grammar.questions])
      items.push({ contentCode, item: exerciseOf(q) });
  }
  const batches = [];
  for (let i=0; i<items.length; i+=100) batches.push({ dryRun: true, items: items.slice(i, i+100) });
  return { curriculum, drafts: { batches, readings: curriculum.lessons.map(unit => readingDraftOf(unit, true)) } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pack = advancedDrafts();
  const { lessons, placement, exam } = pack.curriculum;
  const words = lessons.flatMap(unit => unit.words);
  const placements = placement.flatMap(form => form.questions);
  const output = process.argv.slice(2);
  if (output.length) {
    assert(output.length === 2 && output[0] === '--export-review' && output[1].endsWith('.json'));
    writeFileSync(output[1], JSON.stringify(pack, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  console.log(JSON.stringify({ status: 'PENDING_REVIEW', levels, allowsLearning: false,
    lessons: lessons.length, words: words.length, examples: words.flatMap(w => w.examples).length,
    vocabulary: words.flatMap(w => w.questions).length, grammar: lessons.flatMap(u => u.grammar.questions).length,
    reading: lessons.flatMap(u => u.article.reading).length, placement: placements.length,
    unmeasured: placements.filter(q => q.status === 'UNMEASURED').length,
    examQuestions: exam.flatMap(set => set.questions).length }));
}
