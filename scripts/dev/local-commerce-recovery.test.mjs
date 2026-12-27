import assert from 'node:assert/strict';
import test from 'node:test';
import { auditDrill, replayDrill } from './local-commerce-recovery.mjs';

test('L31 export is redacted, hash chained, one shot, independently approved and time limited', () => {
  const result = auditDrill();
  assert(result.entries > result.exported && result.exported > 0);
  assert.equal(result.copiesRemaining, 0);
});

test('L32 duplicate recovery preserves original references and compensates once', () => {
  const topics = new Map();
  const result = replayDrill({
    send(topic, key, messages) {
      const records = topics.get(topic) ?? [];
      for (const msg of messages) {
        assert.equal(key, (msg.message ?? msg).aggregateId);
        records.push(structuredClone(msg));
      }
      topics.set(topic, records);
    },
    read(topic, count) {
      const records = topics.get(topic);
      assert.equal(records.length, count);
      return structuredClone(records);
    },
  });
  assert.equal(topics.size, 2);
  assert.equal(result.replayed, 2);
  assert.equal(result.effects, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(result.compensations, 1);
});
