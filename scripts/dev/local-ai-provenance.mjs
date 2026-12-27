// Independent check of references displayed by the synthetic local teaching experiment.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const index = JSON.parse(readFileSync(new URL('../../ai/experiments/local-qwen-v1/teaching-grammar-1.json',
  import.meta.url), 'utf8'));
const normalize = text => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function courseCard(cards, code) {
  assert(Array.isArray(cards));
  const hits = cards.filter(card => card.code === code);
  assert.equal(hits.length, 1, 'Expected one visible synthetic course');
  const { title, version, level } = hits[0];
  assert(Number.isSafeInteger(version) && version > 0 && title && level);
  return { code, title, version, level };
}

export function assertCourseRecord(result, card) {
  assert(result.course && card);
  for (const field of ['code', 'version', 'level', 'title']) assert.equal(result.course[field], card[field]);
  const ids = result.source_ids;
  assert.match(ids[0], /^course-[0-9a-f]{64}$/);
  const guide = result.teaching_reference;
  const label = '语法练习聚焦 ';
  const current = ['1.3.5', '1.3.6', '1.3.7', '1.4.0', '1.4.1'].includes(result.prompt_version);
  if (current) assert(result.course.note.includes(label), 'Expected a course grammar topic');
  const topics = result.course.note.split(label).at(-1).replace(/。$/, '').split('、').map(normalize);
  const matches = current ? index.entries.filter(entry => entry.levels.includes(card.level)
    && entry.topics.some(topic => topics.includes(normalize(topic)))) : [];
  assert(matches.length <= 1, 'Ambiguous grammar note');
  if (!matches.length) {
    assert.equal(ids.length, 1);
    assert.equal(guide, undefined);
    return;
  }
  const { id, title, note } = matches[0];
  const expected = { id, note, source: index.source, title, version: index.version };
  assert.deepEqual(guide, expected);
  assert(!result.course.note.includes(note));
  const digest = createHash('sha256').update(JSON.stringify(expected)).digest('hex');
  assert.equal(ids.length, 2);
  assert.equal(ids[1], id + ':' + index.version + ':' + digest);
}
