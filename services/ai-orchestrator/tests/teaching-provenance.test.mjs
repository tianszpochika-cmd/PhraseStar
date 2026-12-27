import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertCourseRecord, courseCard } from '../../../scripts/dev/local-ai-provenance.mjs';

const registry = JSON.parse(readFileSync(new URL('../../../ai/experiments/local-qwen-v1/teaching-grammar-1.json',
  import.meta.url), 'utf8'));
const card = { code: 'lab.practice.sample', title: 'Test', level: 'A2', version: 13 };
const entry = registry.entries.find(row => row.levels.includes(card.level));
const guide = { source: registry.source, version: registry.version, title: entry.title, id: entry.id, note: entry.note };
const digest = createHash('sha256').update(JSON.stringify(guide, Object.keys(guide).sort())).digest('hex');
const course = { ...card, note: '本课语法练习聚焦 ' + entry.topics[0] + '。' };
const single = 'course-' + 'c'.repeat(64);
const sample = { course, prompt_version: '1.3.5', teaching_reference: guide,
  source_ids: [single, entry.id + ':' + registry.version + ':' + digest] };

test('check real catalog issuance, separate guide content and full source digest on replay', () => {
  assertCourseRecord(sample, courseCard([card], card.code));
  assert.throws(() => courseCard([card, card], card.code));
  assert.throws(() => courseCard([], card.code));
  for (const data of [{ code: 'lab.practice.other' }, { version: 14 }, { title: 'Other' }, { level: 'A1' }])
    assert.throws(() => assertCourseRecord(sample, { ...card, ...data }));
  for (const change of [{ source_ids: [single] }, { source_ids: [single, 'grammar-fake'] },
    { teaching_reference: { ...guide, version: '2.0.0' } }, { teaching_reference: { ...guide, note: 'wrong' } }])
    assert.throws(() => assertCourseRecord({ ...sample, ...change }, card));
});

test('legacy or unmatched records never acquire an extra teaching note', () => {
  const unrelated = { ...sample, course: { ...course, note: '语法练习聚焦 ' + entry.topics[0] + ' extended。' } };
  for (const record of [unrelated, { ...sample, prompt_version: '1.3.4' }]) {
    assert.throws(() => assertCourseRecord(record, card));
    assertCourseRecord({ ...record, source_ids: [single], teaching_reference: undefined }, card);
  }
});
