import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { localPlacementPool } from '../../scripts/content/local-placement-pool.mjs';
import { syntheticEdition } from '../../scripts/dev/local-placement-editions.mjs';
import { buildCurriculum } from '../../scripts/content/local-curriculum.mjs';
import { buildAdvanced } from '../../scripts/content/advanced-curriculum.mjs';
import { compilePilot, pilotSource } from '../../scripts/content/lexical-pilot.mjs';
import { workbooks } from '../../scripts/content/practice-workbooks.mjs';

const api = JSON.parse(readFileSync(new URL(
  '../../packages/contracts/fragments/b10/b10-placement-editions.openapi.json', import.meta.url),
'utf8')).components.schemas;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const { editions, summary } = localPlacementPool();
const items = editions.flatMap(e => e.items);
const scripts = '【文字脚本演练，不测听辨】';

test('L26-04 each draft fits PlacementEdition with the current six bands and four quotas', () => {
  assert.deepEqual(editions.map(e => e.items.length), [77, 77, 77, 76]);
  const levels = api.PlacementEditionLevel.enum;
  const dimensions = api.PlacementEditionItem.properties.dimension.enum;
  const quotas = { VOCABULARY: 3, BASIC_GRAMMAR: 3, READING: 2, LISTENING: 2 };
  for (const [i, edition] of editions.entries()) {
    assert.deepEqual(Object.keys(edition).sort(), ['items', 'source', 'title']);
    assert.equal(edition.source, 'LOCAL_SYNTHETIC');
    assert(edition.title.length <= api.PlacementEditionCommand.properties.title.maxLength);
    assert(edition.items.length <= api.PlacementEditionItems.maxItems);
    assert.equal(summary.editions[i].digest, hash(edition));
    assert.deepEqual(new Set(edition.items.map(x => x.level)), new Set(levels));
    for (const dim of dimensions) {
      const set = edition.items.filter(x => x.dimension === dim);
      assert(set.length >= quotas[dim]);
      assert.equal(summary.editions[i].dimensions[dim], set.length);
    }
    for (const q of edition.items) {
      assert.deepEqual(Object.keys(q).sort(), [...api.PlacementEditionItem.required].sort());
      assert.match(q.code, new RegExp(api.PlacementEditionItem.properties.code.pattern));
      assert(q.stem.length <= api.PlacementEditionItem.properties.stem.maxLength);
      assert(q.skill.length <= api.PlacementEditionItem.properties.skill.maxLength);
      assert.match(q.skill, /\p{Script=Han}/u);
      assert.equal(q.options.filter(x => x.optionId === q.correctOption).length, 1);
      assert.match(q.explanation['zh-CN'], /\p{Script=Han}/u);
      assert.match(q.explanation['en-US'], /[A-Za-z]/u);
    }
  }
  for (const dim of dimensions) for (const level of levels) {
    const counts = editions.map(e => e.items.filter(q => q.dimension === dim && q.level === level).length);
    assert(Math.max(...counts) - Math.min(...counts) <= 1);
  }
  assert.deepEqual(summary.editions.flatMap(x => x.missingCells), ['C2/LISTENING']);
  assert.equal(new Set(items.map(q => q.skill)).size, 307);
  assert.equal(new Set(items.map(q => q.stem.normalize('NFKC').trim().toLowerCase())).size, 307);
});

test('L26-04 original material, answer keys and explanations survive partitioning exactly once', () => {
  const courses = [buildCurriculum(), buildAdvanced(), ...['pilot', 'frequent-02', 'upper-03']
    .map(name => compilePilot(pilotSource(name)))];
  const workbook = workbooks();
  const original = courses.flatMap(c => c.placement.flatMap(p => p.questions));
  const expected = new Map([...original, ...workbook.units.map(u => u.placement)].map(q => [q.id, q]));
  assert.equal(courses.flatMap(c => c.lessons).length, 119);
  assert.equal(original.length, 126);
  assert.equal(workbook.units.length, 181);
  assert.equal(expected.size, 307);
  const legacy = new Map(syntheticEdition().items.map(item => [item.code, item]));
  for (const item of items) {
    const question = expected.get(item.code);
    assert(question && expected.delete(item.code));
    assert.equal(item.level, question.level);
    assert.equal(item.dimension, question.dimension);
    assert.deepEqual(item.options, question.options);
    assert.deepEqual(item.explanation, question.explanation);
    assert.equal(item.correctOption, question.answerRule.correctOption);
    if (legacy.has(item.code)) {
      assert.deepEqual(item, legacy.get(item.code));
      legacy.delete(item.code);
    }
    if (question.dimension === 'LISTENING') {
      assert.equal(question.status, 'UNMEASURED');
      assert.equal(question.audioAssetId, null);
      assert.equal(item.stem, scripts + question.transcript + '\n' + question.stem);
    } else assert.equal(item.stem, question.stem);
  }
  assert.equal(expected.size + legacy.size, 0);
  assert.equal(items.filter(i => i.stem.startsWith(scripts)).length, 23);
  assert.equal(summary.textScripts, 23);
  assert.equal(summary.audioVerified, false);
  assert.equal(summary.allowsLearning, false);
  assert.equal(summary.calibration, 'PENDING');
});

test('L26-04 recompile is deterministic, independent of caller mutations and never appends a second copy', () => {
  const other = localPlacementPool();
  assert.equal(summary.digest, hash(editions));
  assert.deepEqual(other, { editions, summary });
  other.editions[0].items.pop();
  other.editions[1].items[0].explanation['en-US'] = '';
  assert.notEqual(hash(other.editions), summary.digest);
  assert.equal(localPlacementPool().summary.digest, summary.digest);
});

test('L26-04 CLI exposes summary only; it accepts no network or output instruction', () => {
  const module = fileURLToPath(new URL('../../scripts/content/local-placement-pool.mjs', import.meta.url));
  const execute = (...args) => spawnSync(process.execPath, [module, ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 60000,
  });
  const valid = execute();
  assert.equal(valid.status, 0);
  assert.deepEqual(JSON.parse(valid.stdout), summary);
  assert.doesNotMatch(valid.stdout, /"items"|"options"|"stem"|"correctOption"|"explanation"/);
  const invalid = execute('--publish');
  assert.notEqual(invalid.status, 0);
  assert.equal(invalid.stdout, '');
});

