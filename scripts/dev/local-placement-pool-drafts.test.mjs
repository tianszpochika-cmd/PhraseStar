// L26-04 • no credentials, running services, review files or Docker required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { localPlacementPool } from '../content/local-placement-pool.mjs';
import { canonicalLikeContentService } from '../content/prepare-phase1-english-units.mjs';
import { syntheticEdition } from './local-placement-editions.mjs';
import { originalReview, sourceProof, checkSourceRows, parsePoolArgs, placementHash, reconcilePool }
  from './local-placement-pool-drafts.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');
const hash = x => sha(JSON.stringify(x));
const pool = localPlacementPool();
const proof = { kind: 'local-placement-drafts', source: 'LOCAL_SYNTHETIC', calibration: 'PENDING',
  allowsLearning: false, inputDigest: pool.summary.digest, sourceDigest: sha('test-source'), reviewDigest: sha('test-review') };
const plan = { editions: pool.editions, proof, signature: hash(proof) };
const write = port => reconcilePool(plan, port, 'save-drafts', plan.signature);

function fixture() {
  const state = { revision: 0, latest: 0, activeVersion: 0, legacy: [[1, sha('original')]], editions: [], actions: [] };
  const contents = new Map();
  const calls = [];
  function insert(draft, status = 'DRAFT', key = 'test-key', request = {}) {
    const version = ++state.latest;
    const revision = ++state.revision;
    if (status === 'PUBLISHED') state.activeVersion = version;
    const { items, title } = structuredClone(draft);
    const meta = { version, title, status, itemCount: items.length };
    const payload = { items };
    contents.set(version, { ...meta, items, source: draft.source });
    state.editions.unshift({ ...meta, parent: 0, contentId: 90000 + version,
      payloadHash: placementHash(payload), storedHash: hash(payload) });
    state.actions.unshift([revision, version, 'SAVE', status, state.activeVersion,
      placementHash({ key }), placementHash(request)]);
    return { revision, version, status, activeVersion: state.activeVersion };
  }
  const port = {
    state: () => structuredClone(state),
    get: (version = state.latest) => structuredClone({
      revision: state.revision, activeVersion: state.activeVersion, selected: contents.get(version),
      editions: state.editions.map(({ version, title, status, itemCount }) => ({ version, title, status, itemCount })),
    }),
    save: (command, key) => {
      calls.push({ command, key });
      assert.equal(command.expectedRevision, state.revision);
      assert.equal(command.action, 'SAVE');
      assert.equal(command.version, 0);
      assert.equal(command.source, 'LOCAL_SYNTHETIC');
      assert.deepEqual(Object.keys(command).sort(), ['action', 'expectedRevision', 'items', 'source', 'title', 'version']);
      return insert(command, 'DRAFT', key, command);
    },
  };
  return { port, insert, state, calls, contents };
}

test('L26-04 no implicit network or write mode, no alternate operation or unpinned creation', () => {
  assert.deepEqual(parsePoolArgs([]), { mode: 'offline' });
  assert.deepEqual(parsePoolArgs(['--preflight']), { mode: 'preflight' });
  assert.deepEqual(parsePoolArgs(['--verify']), { mode: 'verify' });
  assert.equal(parsePoolArgs(['--save-drafts', '--expect', plan.signature]).signature, plan.signature);
  for (const invalid of [['--publish'], ['--save-drafts'], ['--save-drafts', '--expect', 'stale'],
    ['--save-drafts', '--expect', plan.signature, 'extra'], ['--preflight', '--save-drafts']]) {
    assert.throws(() => parsePoolArgs(invalid));
  }
});

test('L26-04 review is pinned to the original intro revision and every checked choice', () => {
  const items = syntheticEdition().items;
  const answers = items.map(x => x.correctOption).join('');
  const receipt = { revision: hash(items), answers };
  assert.equal(originalReview(items, receipt).matched, 30);
  assert.throws(() => originalReview(items.slice(1), receipt));
  assert.throws(() => originalReview([...items].reverse(), receipt));
  assert.throws(() => originalReview(items, { ...receipt, answers: answers.slice(1) }));
  assert.throws(() => originalReview(items, { ...receipt, answers: answers.slice(0, 29) + (answers[29] === 'b' ? 'a' : 'b') }));
});

test('L26-04 pack checks reject altered input, wrong owner, incomplete or non-draft source', () => {
  const contentCode = 'VOCAB-EN-LAB-WORKBOOK-C1-01', sourceCode = 'LOCAL-EN-WORKBOOK-V1', licenseCode = 'PENDING-REVIEW';
  const row = { kind: 'GRAMMAR_POINT', stem: 'sample', fields: { rule: 'sample text' } };
  const batches = [{ dryRun: true, items: [{ contentCode, item: row }] }], readings = [];
  const pack = { status: 'DRAFT_ONLY', allowsLearning: false, contentCode, sourceCode, licenseCode, batches, readings,
    sourceDigest: sha('source'), reviewDigest: sha('review'), inputDigest: hash({ batches, readings }) };
  const sourceRow = [contentCode, sourceCode, licenseCode, 0, 'item', row.stem, 'DRAFT', row.fields, row.kind];
  assert.equal(sourceProof('workbook', 'c1-01', pack).reviewDigest, pack.reviewDigest);
  for (const change of [{ reviewDigest: '' }, { sourceDigest: 'stale' }, { inputDigest: sha('other') },
    { allowsLearning: true }, { licenseCode: 'PUBLISHED' }]) {
    assert.throws(() => sourceProof('workbook', 'c1-01', { ...pack, ...change }));
  }
  assert.equal(checkSourceRows([pack], [sourceRow]).sourceRows, 1);
  for (const changed of [[], [sourceRow, sourceRow], ...[[0, 'OTHER'], [1, 'OTHER'], [2, 'OTHER'],
    [3, 1], [6, 'PUBLISHED'], [7, { rule: 'changed' }]].map(([i, val]) => [sourceRow.with(i, val)])]) {
    assert.throws(() => checkSourceRows([pack], changed));
  }
});

test('L26-04 content owner hash preserves literal line breaks and ignores object key order', () => {
  const payload = { items: [{ stem: '脚本\nQuestion?', text: 'A "quoted" path \\ here' }] };
  const ownerText = canonicalLikeContentService(payload).replace('脚本\\n', '脚本\n');
  assert.equal(placementHash(payload), sha(ownerText));
  assert.notEqual(placementHash(payload), sha(canonicalLikeContentService(payload)));
  assert.equal(placementHash({ b: 2, a: 1 }), placementHash({ a: 1, b: 2 }));
});

test('L26-04 preflight is read-only, each SAVE has parent zero and current revision, rerun is empty', async () => {
  const { port, insert, state, calls } = fixture();
  insert(syntheticEdition(), 'PUBLISHED');
  const before = structuredClone(state);
  const report = await reconcilePool(plan, port, 'preflight');
  assert.equal(report.pending, 4);
  assert.deepEqual(state, before);
  await assert.rejects(reconcilePool(plan, port, 'verify'), /incomplete/);
  const saved = await write(port);
  assert.equal(saved.created, 4);
  assert.deepEqual(calls.map(c => c.command.expectedRevision), [1, 2, 3, 4]);
  assert.equal(new Set(calls.map(c => c.key)).size, 4);
  assert.equal(state.activeVersion, 1);
  assert.deepEqual(state.editions.slice(4), before.editions);
  assert.deepEqual(state.actions.slice(4), before.actions);
  assert.equal((await write(port)).created, 0);
  assert.equal((await reconcilePool(plan, port, 'verify')).pending, 0);
  assert.equal(calls.length, 4);
  assert.doesNotMatch(JSON.stringify(saved), /correctOption|explanation|request_key_hash/);
});

test('L26-04 equivalent older editions with another title or order are preserved without duplicate creation', async () => {
  const { port, insert, calls } = fixture();
  const previous = structuredClone(pool.editions[1]);
  previous.title = 'Earlier local review';
  previous.items.reverse();
  previous.items[0].options.reverse();
  insert(previous, 'PUBLISHED');
  const result = await write(port);
  assert.equal(result.created, 3);
  assert.equal(result.editions[1].version, 1);
  assert.equal(result.editions[1].status, 'PUBLISHED');
  assert.equal(calls.length, 3);
});

test('L26-04 restart after a lost receipt skips the already appended record', async () => {
  const { port, calls } = fixture();
  const flaky = { ...port, save(req, key) { port.save(req, key); throw Error('Lost reply'); } };
  await assert.rejects(write(flaky), /Lost reply/);
  assert.equal((await write(port)).created, 3);
  assert.equal(calls.length, 4);
  assert.equal(new Set(calls.map(c => c.key)).size, 4);
});

test('L26-04 preflight conflicts cannot generate writes, mismatched postconditions prevent subsequent commands', async () => {
  const bad = structuredClone(plan);
  bad.editions[0].source = 'OTHER';
  const { port, calls, insert } = fixture();
  await assert.rejects(reconcilePool(bad, port, 'save-drafts', plan.signature));
  await assert.rejects(reconcilePool(plan, port, 'save-drafts', sha('wrong')));
  insert({ ...syntheticEdition(), title: plan.editions[0].title });
  await assert.rejects(write(port), /Conflicting/);
  assert.equal(calls.length, 0);
  for (const mutate of [x => x.activeVersion++, x => x.actions[0][3] = 'SUBMIT',
    x => x.editions[0].parent = 1, x => x.editions[0].payloadHash = sha('bad'), x => x.legacy.length = 0]) {
    const w = fixture();
    const corrupt = { ...w.port, save(req, key) { const result = w.port.save(req, key); mutate(w.state); return result; } };
    await assert.rejects(write(corrupt));
    assert.equal(w.calls.length, 1);
  }
});

