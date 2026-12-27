import test from 'node:test';
import assert from 'node:assert/strict';
import { distribution, heapKiB, kafkaLag } from './local-readiness-load.mjs';

test('L48 latency uses nearest rank and reports failures without silently dropping attempts', () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ ms: 100 - i, outcome: i === 0 ? 'timeout' : 'ok' }));
  assert.deepEqual(distribution(rows), { samples: 100, errors: 1, errorPct: 1, p50Ms: 50, p95Ms: 95, p99Ms: 99 });
  assert.equal(distribution([]), null);
});

test('JVM telemetry adds used heap pools only and rejects missing values', () => {
  assert.equal(heapKiB('  OC   OU EU S0U S1U MC\n 800 12.5 3.5 1 2 35'), 19);
  assert.throws(() => heapKiB('OC OU EU S0U\n80 1 2 3'));
});

test('Unknown Kafka offsets are not reported as zero', () => {
  const unknown = 'GROUP TOPIC PARTITION CURRENT-OFFSET LOG-END-OFFSET LAG\ncg topic 0 - 3 -';
  assert.deepEqual(kafkaLag(unknown), { knownPartitions: 0, unknownPartitions: 1, summedOffsets: null });
  assert.deepEqual(kafkaLag(unknown + '\ncg topic 1 4 6 2\ncg topic 2 5 8 3'),
    { knownPartitions: 2, unknownPartitions: 1, summedOffsets: 5 });
});
