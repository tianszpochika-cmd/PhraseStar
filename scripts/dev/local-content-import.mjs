// Operates only on the generated, unpublished local review set. There is no approval or release command.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { buildOwnerDrafts } from '../content/local-curriculum.mjs';
import { localClient } from './local-learner.mjs';

const options = process.argv.slice(2);
assert.ok(options.every(arg => ['--drafts','--sample'].includes(arg) || /^--after-days=\d+$/.test(arg)),
  'Use [--drafts] [--sample | --after-days=N]');
const apply = options.includes('--drafts');
const sample = options.includes('--sample');
const source = buildOwnerDrafts();
const after = Number(options.find(x => x.startsWith('--after-days='))?.split('=')[1] ?? 0);
assert.ok(after < source.readings.length && !(sample && after));
// Start at the first word of the requested lesson. Its tag matches the content code.
const all = source.batches.flatMap(part => part.items);
const first = all.findIndex(row => row.lexeme?.tags?.includes(source.readings[after].contentCode));
assert.ok(first >= 0 && all.slice(0,first).filter(row => row.item?.kind === 'GRAMMAR_POINT').length === after);
const pending = sample ? all.slice(0,8) : all.slice(first);
const parts = [];
for (let start = 0; start < pending.length; start += 100) parts.push({items:pending.slice(start,start+100)});
const readings = sample ? source.readings.slice(0,1) : source.readings.slice(after);
const client = localClient();
const base = '/admin/content-commands';
const batch = base + '/import/batch';
const fingerprint = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const stats = { checked:0, invalid:0, skipped:0, accepted:0, failed:0, readingReceipts:0 };
let commandCount = 0;
async function post(route, body, key) {
  // Leave room for the UI under the registered per-account admin limit.
  if (commandCount && commandCount % 20 === 0) await wait(61000);
  ++commandCount;
  return client.call('POST', route, body, [200,201,202], key);
}
try {
  await client.start('editor');
  await client.qualify();
  for (const {items} of parts) {
    assert.ok(items.length > 0 && items.length <= 100);
    for (const entry of items) {
      const draft = entry.item ?? entry.lexeme;
      assert.equal(draft.sourceCode,'LOCAL-EN-EDITORIAL-V1');
      assert.equal(draft.licenseCode,'PENDING-REVIEW');
    }
    const check = await post(batch,{items,dryRun:true});
    assert.ok(check.dryRun && check.total === items.length && check.accepted === 0);
    stats.checked += check.total;
    stats.invalid += check.invalid;
    if (check.invalid) console.error(check.items.filter(x=>x.status==='INVALID').map(x=>[x.index,x.errorCode]));
  }
  assert.equal(stats.invalid,0,'Correct invalid input before creating any draft');
  if (apply) {
    for (const {items} of parts) {
      const key = 'local-items-' + fingerprint(items);
      const result = await post(batch,{items},key);
      for (const field of ['accepted','skipped','failed']) stats[field] += result[field];
      if (result.failed) console.error(result.items.filter(x=>x.status==='FAILED').map(x=>[x.index,x.errorCode]));
      assert.ok(result.total === items.length && result.failed === 0 && result.skipped + result.accepted === items.length);
    }
    for (const draft of readings) {
      assert.ok(draft.command === 'CREATE_DRAFT' && draft.expectedStateVersion === 0
        && draft.content.sourceCode === 'LOCAL-EN-EDITORIAL-V1' && draft.content.licenseCode === 'PENDING-REVIEW');
      const receipt = await post(base,draft,'local-read-' + fingerprint(draft));
      assert.ok(receipt && (receipt.contentVersionId || receipt.commandId), 'Missing draft receipt');
      stats.readingReceipts++;
    }
  }
  console.log(JSON.stringify({result:'PASS', mode:apply?'DRAFT_ONLY':'DRY_RUN', ...stats}));
} catch (error) {
  console.error(JSON.stringify({result:'FAIL', ...stats, last:client.calls.at(-1), error:error.message}));
  process.exitCode=1;
} finally { await client.finish(); }
