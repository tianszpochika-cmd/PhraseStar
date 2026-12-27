import assert from 'node:assert/strict';
import test from 'node:test';
import { digestRows, verifyInventory } from '../windows-mysql.mjs';

const row = (kind, char) => kind + ':' + char.repeat(64);
const data = [row('O', 'a'), row('O', 'b'), row('T', 'c')];
const counts = ['2', '1', 'migration-v1'];

test('lab row digests are ordered, normalized and sensitive to same-size changes', () => {
  const hash = digestRows(data.join('\n'), counts);
  assert.equal(hash, digestRows(data.join('\r\n'), counts));
  assert.notEqual(hash, digestRows([data[1], data[0], data[2]].join('\n'), counts));
  assert.notEqual(hash, digestRows([data[0], data[1], row('T', 'e')].join('\n'), counts));
  assert.match(digestRows('', ['0','0']), /^[a-f0-9]{64}$/);
  for (const bad of [data.slice(1), [...data].reverse(), [data[0], data[1], 'unrecognized']]) {
    assert.throws(() => digestRows(bad.join('\n'), counts), /incomplete digest/);
  }
});

test('older evidence cannot be reported as a row match and broken receipts do not downgrade', () => {
  const digest = digestRows(data.join('\n'), counts);
  const current = { inventoryVersion: 1, inventory: digest };
  assert.equal(verifyInventory({}, digest), 'legacy-counts-and-tables');
  assert.equal(verifyInventory(current, digest), 'row-digest-v1');
  for (const invalid of [{ inventoryVersion: 1 }, { inventory: digest }, { ...current, inventoryVersion: 2 },
    { ...current, inventory: '0'.repeat(64) }]) {
    assert.throws(() => verifyInventory(invalid, digest), /differs/);
  }
});
