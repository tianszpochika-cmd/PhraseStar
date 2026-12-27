import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildCurriculum, buildOwnerDrafts } from '../../scripts/content/local-curriculum.mjs';
import { compareDrafts } from '../../scripts/content/check-local-drafts.mjs';
import { curriculumReport, previewCoverage, validateCurriculum, validateFixtureDraft } from '../../scripts/content/local-curriculum-check.mjs';

const pack = buildCurriculum();
const read = name => JSON.parse(readFileSync(new URL('../../' + name, import.meta.url), 'utf8'));
const contract = read('packages/contracts/fragments/b9/b9-content.openapi.json').components.schemas;
const shared = read('packages/contracts/fragments/b9/b9-shared.openapi.json').components.schemas;

function shape(schema, value) {
  if (schema.$ref) {
    const name = schema.$ref.split('/').at(-1);
    return shape(contract[name] ?? shared[name], value);
  }
  if (schema.enum) assert.ok(schema.enum.includes(value), String(value));
  if (schema.type === 'object') {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    for (const key of schema.required ?? []) assert.ok(Object.hasOwn(value, key), key);
    for (const [key, child] of Object.entries(value)) {
      const prop = schema.properties?.[key];
      if (prop) shape(prop, child);
      else assert.notEqual(schema.additionalProperties, false, key);
    }
  }
  if (schema.type === 'integer') {
    assert.ok(Number.isSafeInteger(value));
    assert.ok(value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity));
  }
  if (schema.type === 'string') {
    assert.equal(typeof value, 'string');
    if (schema.pattern) assert.match(value, new RegExp(schema.pattern, 'u'));
    assert.ok(value.length >= (schema.minLength ?? 0) && value.length <= (schema.maxLength ?? Infinity));
  }
  if (schema.type === 'array') {
    assert.ok(Array.isArray(value));
    assert.ok(value.length >= (schema.minItems ?? 0) && value.length <= (schema.maxItems ?? Infinity));
    for (const item of value) shape(schema.items, item);
  }
}

test('R1-025: unaudited owner material has no release rights, no listening scores and no sealed bank writes', () => {
  assert.equal(pack.provenance.allowsLearning, false);
  assert.equal(pack.provenance.reviewer, null);
  assert.deepEqual(pack.placement.map(paper => paper.level), ['A1', 'A2', 'B1']);
  const report = curriculumReport(pack);
  assert.equal(report.placementQuestions, 30);
  assert.equal(report.listeningUnmeasured, 6);
  assert.equal(report.missingVariants, 0);
  assert.equal(report.practiceQuestions, pack.lessons.length * 21);
  assert.ok(pack.lessons.length >= 14);
  for (const paper of pack.placement) {
    assert.equal(paper.feedback, 'AFTER_COMPLETION');
    assert.equal(paper.questions.filter(q => q.status === 'DRAFT').length, 8);
    assert.equal(paper.calibration, 'PENDING');
  }
  assert.doesNotMatch(JSON.stringify(buildOwnerDrafts(pack)), /p1\.placement\.v1|transcript|placement_item|authorizationEvidenceRef|allowsLearning|readingRuleSeal/);
});

test('R1-070: batches for vocabulary and exercises match owner shapes, carry no grant and precheck only', () => {
  const { batches, readings } = buildOwnerDrafts(pack);
  assert.deepEqual({ batches, readings }, buildOwnerDrafts());
  assert.equal(batches.flatMap(b => b.items).length, pack.lessons.length * 24);
  for (const batch of batches) {
    assert.equal(batch.dryRun, true);
    assert.ok(batch.items.length > 0 && batch.items.length <= 100);
    for (const entry of batch.items) {
      assert.equal(entry.contentCode, 'VOCAB-PHASE1');
      if (entry.lexeme) {
        shape(contract.LexemeUpsertInput, entry.lexeme);
        assert.ok(entry.lexeme.senses[0].examples[0].en.includes(entry.lexeme.headword));
      } else {
        shape(contract.ContentItemUpsertInput, entry.item);
        if (entry.item.kind === 'EXERCISE') {
          const { answerIndex, options } = entry.item.fields;
          assert.ok(options[answerIndex]);
        }
      }
    }
  }
  assert.equal(readings.length, pack.lessons.length);
  for (const command of readings) {
    assert.equal(command.command, 'CREATE_DRAFT');
    assert.equal(command.expectedStateVersion, 0);
    shape(contract.B9ContentDraftInput, command.content);
    assert.equal(command.content.gradableQuestions.length, 3);
    assert.doesNotMatch(JSON.stringify(command.content.items), /answer|correctOption|explanation|solution/i);
    assert.doesNotMatch(JSON.stringify(command.content.readingArticle), /answerRule|correctOption|evidenceBlockId|explanation/);
    assert.match(command.content.contentHash, /^[a-f0-9]{64}$/u);
  }
});

test('R1-030: 5/15/30/45 minute plans reserve time for supplied reviews without claiming future availability', () => {
  for (const minutes of [5, 15, 30, 45]) {
    for (const days of [14, 30, 90]) {
      const result = previewCoverage(pack, { days, minutes, due: [{ day: 2, minutes: 1, id: 'review-1' }] });
      assert.equal(result.scheduledDays, Math.min(pack.lessons.length, days));
      assert.equal(result.missingDays.length, Math.max(0, days - pack.lessons.length));
      assert.equal(result.repeatedFraction, 0);
      assert.deepEqual(result.schedule[1].review.scheduled, ['review-1']);
      assert.deepEqual(result.schedule[0].review.scheduled, []);
      for (const row of result.schedule.slice(0, 14)) {
        assert.ok(row.tasks.vocabulary.ids.length && row.tasks.grammar.ids.length && row.tasks.reading.ids.length);
        const total = Object.values(row.tasks).reduce((n, task) => n + task.minutes, row.review.minutes);
        assert.equal(total, minutes);
      }
      for (const day of result.missingDays) assert.equal(result.schedule[day - 1].lesson, null);
    }
  }
});

test('R1-054: preview defers reviews, never invents a result or offers an empty direction', () => {
  const due = [{ day: 1, minutes: 1, id: 'a' }, { day: 1, minutes: 1, id: 'b' }];
  const input = { days: 14, minutes: 5, due };
  const { schedule } = previewCoverage(pack, input);
  assert.deepEqual(schedule[0].review, { minutes: 1, scheduled: ['a'], deferred: ['b'] });
  assert.deepEqual(schedule[1].review, { minutes: 1, scheduled: ['b'], deferred: [] });
  assert.throws(() => previewCoverage(pack, { ...input, due: [...due, due[0]] }), /due.id/);
  assert.throws(() => previewCoverage(pack, { ...input, minutes: 10 }), /时长/);
  assert.throws(() => previewCoverage(pack, { ...input, goal: 'CET6' }), /EXAM_BANK_PENDING/);
});

test('R1-051: adverse edits fail before the compiler can emit owner input', () => {
  const cases = [
    [(p, u) => { u.prerequisites = [u.id]; }, /prerequisites/],
    [(p, u) => { u.article.articleId = 266003; }, /articleId/],
    [(p, u) => { u.article.blocks[1].answerRule = {}; }, /不得包含答案/],
    [(p, u) => { u.article.blocks[1].translation = ''; }, /translation/],
    [(p, u) => { u.article.reading[1].evidenceBlockId = 'block-3'; }, /evidenceBlockId/],
    [(p, u) => { u.article.reading[1].options[2].label = u.article.reading[1].options[1].label; }, /options/],
    [(p, u) => { u.article.reading[1].answerRule.correctOption = 'z'; }, /correctOption/],
    [(p, u) => { u.words[1].blockId = 'block-3'; }, /blockId/],
    [(p, u) => { u.words[0].questions[2].variantIds[0] = u.words[0].questions[2].id; }, /variantIds/],
    [(p, u) => { u.words[0].questions[1].version = 2; }, /版本/],
    [(p, u) => { u.words[0].questions[1].explanation = ' '; }, /explanation/],
    [(p, u) => { u.grammar.questions[1].model = 'Wrong.'; }, /fillIn/],
    [(p, u) => { u.level = 'X9'; }, /level/],
    [(p, u) => { u.title = '<script>demo'; }, /标记/],
    [(p, u) => { u.status = 'published'; }, /状态/],
    [p => { p.tracks[1].lessonIds.reverse(); }, /顺序/],
    [p => { p.provenance.allowsLearning = true; }, /provenance/],
    [p => { p.placement[1].questions[8].audioAssetId = 'missing'; }, /audioAssetId/],
    [p => { p.placement[1].questions[8].status = 'SCORED'; }, /未测/],
    [p => { p.placement[1].questions[1].stem = p.placement[1].questions[0].stem; }, /重复/],
  ];
  for (const [edit, expected] of cases) {
    const modified = structuredClone(pack);
    edit(modified, modified.lessons[0]);
    assert.throws(() => validateCurriculum(modified), expected);
    assert.throws(() => buildOwnerDrafts(modified), expected);
  }
});

test('L27: independent chapter paths, immutable article IDs and no fallback to earlier material', () => {
  for (const [level, samples] of Object.entries({
    A1: [['gate', 410001], ['locker', 410033]], A2: [['return', 410006]], B1: [['mentor', 410030], ['volunteerfair', 410090]],
  })) {
    for (const [key, articleId] of samples) {
      const unit = pack.lessons.find(u => u.id === 'local.en.' + key);
      assert.equal(unit.level, level);
      assert.equal(unit.article.articleId, articleId);
      assert.deepEqual(unit.article.reading.map(q => q.itemId), [1, 2, 3].map(i => articleId * 100 + i));
    }
    const route = previewCoverage(pack, { days: 30, minutes: 15, startLevel: level });
    assert.ok(route.schedule.every(d => d.level === level && d.version === 1));
  }
  const all = previewCoverage(pack, { days: 90, minutes: 45 });
  assert.equal(new Set(all.schedule.map(d => d.lesson)).size, 90);
  assert.deepEqual(all.missingDays, []);
  const foundation = previewCoverage(pack, { days: 90, minutes: 15, goal: 'ZERO_BASIS' });
  assert.equal(foundation.scheduledDays, 30);
  assert.equal(foundation.missingDays[0], 31);
  const changed = structuredClone(pack);
  changed.tracks[1].chapters[1].lessons[1].version++;
  assert.throws(() => validateCurriculum(changed), /引用版本/);
});

test('L39: constrained fixture accepts only draft content with an example and a valid paragraph reference', () => {
  const draft = {
    prompt_version: '1.0.0', model: 'fixture-v1', source: 'MOCK', status: 'draft', level: 'A1',
    words: [{ headword: 'pen', meaningCn: '钢笔', example: { en: 'I have a pen.', cn: '我有一支钢笔。' } }],
    reading: { title: 'New', blocks: [{ text: 'My pen is blue.', translation: '我的笔是蓝色的。' }] },
    questions: [{ stem: 'What is blue?', options: ['A pen', 'A dog', 'A hat'], answerIndex: 0,
      explanation: '主语是钢笔。', evidenceBlockId: 'block-1' }],
  };
  assert.deepEqual(validateFixtureDraft(draft), { status: 'VALID_DRAFT', words: 1, blocks: 1, questions: 1, allowsLearning: false });
  for (const mutate of [
    d => { d.status = 'published'; }, d => { d.questions[0].answerIndex = -1; },
    d => { d.questions[0].evidenceBlockId = 'block-2'; }, d => { d.reading.blocks[0].solution = 'A'; },
    d => { d.words[0].example.en = 'I have a hat.'; }, d => { d.words[0].example.cn = ''; },
  ]) {
    const broken = structuredClone(draft);
    mutate(broken);
    assert.throws(() => validateFixtureDraft(broken));
  }
});

test('L25: paragraph references are opt-in on the owner input and never renumber existing questions', () => {
  const initial = buildOwnerDrafts(pack);
  const revised = buildOwnerDrafts(pack, { withReadingEvidence: true });
  assert.deepEqual(initial.batches, revised.batches);
  for (const [index, draft] of revised.readings.entries()) {
    const old = initial.readings[index].content;
    shape(contract.B9ContentDraftInput, draft.content);
    assert.notEqual(draft.content.contentHash, old.contentHash);
    assert.deepEqual(old.readingArticle, draft.content.readingArticle);
    for (const [n, q] of draft.content.gradableQuestions.entries()) {
      assert.deepEqual(q, { ...old.gradableQuestions[n], evidenceBlockId: pack.lessons[index].article.blocks[n].blockId });
      assert.ok(!Object.hasOwn(old.gradableQuestions[n], 'evidenceBlockId'));
    }
  }
});

test('L28: compare the actual owner fields, refuse leaks, duplicates, edited choices and missing rows', () => {
  const drafts = buildOwnerDrafts(pack);
  const facts = drafts.batches.flatMap(batch => batch.items).map(entry => entry.item
    ? ['item', entry.item.stem, 'DRAFT', entry.item.fields, entry.item.kind]
    : ['word', entry.lexeme.headword, 'DRAFT', entry.lexeme]);
  for (const { contentCode, content } of drafts.readings) {
    const blocks = content.readingArticle.blocks.map((block, i) => ({ ...block, blockId: 'block-' + (i + 1), blockIndex: i }));
    facts.push(['article', contentCode, 'DRAFT', {
      ...content.readingArticle, title: content.title, cefrLevel: content.targetLevel, blocks,
    }, content.gradableQuestions, 'PENDING', 0]);
  }
  assert.equal(compareDrafts(drafts, facts).result, 'PASS');
  assert.equal(compareDrafts(drafts, facts.slice(1)).result, 'FAIL');
  assert.equal(compareDrafts(drafts, [...facts, facts[0]]).result, 'FAIL');
  assert.equal(compareDrafts(drafts, [...facts, ['unexpected-public-projection']]).result, 'FAIL');
  const changed = structuredClone(facts);
  changed.at(-1)[4][0].options[0].label = 'Edited';
  assert.equal(compareDrafts(drafts, changed).result, 'FAIL');
});

test('R1-070: CLI cannot apply, overwrite source or publish', () => {
  for (const args of [['--apply'], ['--publish'], ['--export-review', 'content/assessments/placement-v1.json']]) {
    const result = spawnSync(process.execPath, ['scripts/content/local-curriculum.mjs', ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /只支持|EEXIST/);
  }
});
