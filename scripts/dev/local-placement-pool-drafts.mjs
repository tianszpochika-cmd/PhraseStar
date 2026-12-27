// L26-04. No arguments: local files only. --preflight: verify current source, owner
// and read permissions. --save-drafts --expect SIGNATURE: append missing drafts only.
// No command in this tool can submit, activate or edit an existing edition.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { localPlacementPool } from '../content/local-placement-pool.mjs';
import { reviewedCourse, reviewedUnit } from '../content/reviewed-intake.mjs';
import { workbooks } from '../content/practice-workbooks.mjs';
import { buildOwnerDrafts } from '../content/local-curriculum.mjs';
import { compareDrafts } from '../content/check-local-drafts.mjs';
import { syntheticEdition } from './local-placement-editions.mjs';
import { gatewayOrigin, iamOrigin } from './local-iam.mjs';
import { localClient } from './local-learner.mjs';
import { root, safeDirectory, checkDocker, containers, run } from './windows/local.mjs';

const runtime = join(root, '.runtime');
const preflight = join(runtime, 'editorial-preflight');
const route = '/admin/content-commands/placement/editions';
const source = 'LOCAL_SYNTHETIC';
const prefix = '【本地合成】定级候选 A1–C2 · ';
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const hash = value => sha(JSON.stringify(value));

function readProof(path) {
  safeDirectory(runtime);
  safeDirectory(join(path, '..'));
  const stat = lstatSync(path);
  assert(stat.isFile() && stat.nlink === 1 && stat.size <= 32768, 'Unexpected review file');
  return JSON.parse(readFileSync(path, 'utf8'));
}

// The original edition predates the L23 vocabulary/workbook intake. Its entire set
// of 30 questions has a separate blind receipt pinned to the exact editor payload.
export function originalReview(items, receipt) {
  const revision = hash(items);
  assert(items.length === 30 && receipt.revision === revision && typeof receipt.answers === 'string',
    'Original edition review is missing or stale');
  const answers = receipt.answers.replace(/\s+/g, '');
  assert(/^[abc]{30}$/.test(answers) && items.every((q, i) => q.correctOption === answers[i]),
    'Unresolved original placement review');
  return { revision, matched: 30, allowsLearning: false };
}

export function sourceProof(kind, name, bundle) {
  const { sourceDigest, inputDigest, reviewDigest, sourceCode, licenseCode, contentCode } = bundle;
  assert(bundle.status === 'DRAFT_ONLY' && bundle.allowsLearning === false && licenseCode === 'PENDING-REVIEW');
  assert(/^(course|workbook)$/.test(kind) && /^[a-z0-9-]+$/.test(name));
  assert(contentCode === 'VOCAB-EN-LAB-' + kind.toUpperCase() + '-' + name.toUpperCase());
  assert(sourceCode === 'LOCAL-EN-' + kind.toUpperCase() + '-V1');
  assert([sourceDigest, inputDigest, reviewDigest].every(d => /^[a-f0-9]{64}$/.test(d)));
  assert(inputDigest === hash({ batches: bundle.batches, readings: bundle.readings }), 'Source input digest changed');
  return { kind, name, contentCode, sourceCode, licenseCode, sourceDigest, inputDigest, reviewDigest };
}

export function placementPoolPlan() {
  const { editions, summary } = localPlacementPool();
  const intro = syntheticEdition().items;
  const receipt = readProof(join(runtime, 'editorial-workbooks', 'local-placement-intro.answers.json'));
  const initial = originalReview(intro, receipt);
  const first = buildOwnerDrafts();
  const books = workbooks();
  const packs = [{ ...first, contentCode: 'VOCAB-PHASE1', sourceCode: 'LOCAL-EN-EDITORIAL-V1' }];
  const reviewed = [];
  function requireProof(kind, name, bundle) {
    const proof = sourceProof(kind, name, bundle);
    const path = join(preflight, hash(proof) + '.json');
    assert(existsSync(path) && isDeepStrictEqual(readProof(path), proof), 'Unverified intake: ' + name);
    reviewed.push(proof);
    packs.push(bundle);
  }
  for (const course of ['advanced', 'pilot', 'frequent-02', 'upper-03']) {
    requireProof('course', course, reviewedCourse(course));
  }
  for (const file of new Set(books.units.map(u => u.file))) {
    requireProof('workbook', file, reviewedUnit(file, books));
  }
  assert(reviewed.length === 59 && books.units.length === 181, 'Complete review set required');
  const proof = {
    kind: 'local-placement-drafts', source, calibration: 'PENDING', allowsLearning: false,
    sourceDigest: hash([initial.revision, ...reviewed.map(p => p.sourceDigest)]),
    inputDigest: summary.digest,
    reviewDigest: hash([initial, ...reviewed]),
  };
  return { editions, summary, packs, proof, signature: hash(proof) };
}

// Owner hash uses the Java ContentPayloadHash representation, including literal newlines
// between transcript and question. JSON.stringify would escape those as backslash + n.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(x => canonical(x) + ';').join('') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(k => canonical(k) + ':' + canonical(value[k]) + ';').join('') + '}';
  }
  return typeof value === 'string' ? '"' + value.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"' : String(value);
}
export const placementHash = value => sha(canonical(value));

export function parsePoolArgs(args) {
  if (!args.length) return { mode: 'offline' };
  if (args.length === 1 && ['--preflight', '--verify'].includes(args[0])) return { mode: args[0].slice(2) };
  assert(args.length === 3 && args[0] === '--save-drafts' && args[1] === '--expect' &&
    /^[a-f0-9]{64}$/.test(args[2]), 'Use --preflight or --save-drafts --expect SIGNATURE');
  return { mode: 'save-drafts', signature: args[2] };
}

function readOnlyQuery(container, sql) {
  const rows = run('docker', ['exec', '-i', container, 'sh', '-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --database=content_service --default-character-set=utf8mb4 --batch --skip-column-names --raw'],
  { input: 'START TRANSACTION READ ONLY;\n' + sql + '\nCOMMIT;\n' });
  return rows ? rows.split(/\r?\n/).map(row => JSON.parse(row)) : [];
}

// One read-only owner snapshot across all source packs; compare each pack separately
// so an otherwise identical field in another pack can never satisfy a missing record.
export function checkSourceRows(packs, rows) {
  const groups = new Map(packs.map(pack => [pack.contentCode, { pack, rows: [] }]));
  const articles = new Map();
  for (const pack of packs) for (const { contentCode } of pack.readings) {
    assert(!articles.has(contentCode), 'Duplicate source article');
    articles.set(contentCode, pack.contentCode);
  }
  for (const [pack, src, license, published, kind, ...rest] of rows) {
    const owner = groups.get(kind === 'article' ? articles.get(rest[0]) : pack);
    assert(owner && src === owner.pack.sourceCode && license === 'PENDING-REVIEW' && published === 0,
      'Changed rights or public source');
    owner.rows.push([kind, ...rest]);
  }
  for (const { pack, rows: found } of groups.values()) {
    const report = compareDrafts(pack, found);
    assert(report.result === 'PASS', 'Owner source mismatch: ' + pack.contentCode);
  }
  return { sourcePacks: groups.size, sourceRows: rows.length, sourceArticles: articles.size };
}

function verifyOwnerSources(query, packs) {
  const packCodes = packs.map(p => p.contentCode);
  const articles = packs.flatMap(p => p.readings.map(a => a.contentCode));
  assert(packCodes.every(k => /^[A-Z0-9-]+$/.test(k)) && articles.length === 300 &&
    articles.every(k => /^local\.en\.[a-z0-9.-]+$/.test(k)), 'Unexpected local source codes');
  const selected = packCodes.map(k => "'" + k + "'").join(',');
  const readings = articles.map(k => "'" + k + "'").join(',');
  const records = query(`
    SELECT JSON_ARRAY(pack_code,fields_json->>'$.sourceCode',fields_json->>'$.licenseCode',0,
      'word',headword,availability,fields_json) FROM lexeme
      WHERE tenant_id='platform' AND pack_code IN (${selected})
        AND (pack_code <> 'VOCAB-PHASE1' OR fields_json->>'$.sourceCode'='LOCAL-EN-EDITORIAL-V1');
    SELECT JSON_ARRAY(pack_code,source_code,license_code,0,'item',stem,availability,fields_json,kind)
      FROM content_item WHERE tenant_id='platform' AND pack_code IN (${selected})
        AND (pack_code <> 'VOCAB-PHASE1' OR source_code='LOCAL-EN-EDITORIAL-V1');
    SELECT JSON_ARRAY('',v.rights_source_code,v.rights_license_code,
      EXISTS(SELECT 1 FROM content_public_projection p WHERE p.content_id=d.content_id)+0,
      'article',d.content_code,v.status,JSON_EXTRACT(v.payload_json,'$.readingArticle'),
      JSON_EXTRACT(v.payload_json,'$.gradableQuestions'),v.copyright_status,v.rights_allows_learning+0)
      FROM content_definition d JOIN content_version v ON v.content_id=d.content_id
      WHERE d.tenant_id='platform' AND d.content_code IN (${readings});`);
  return checkSourceRows(packs, records);
}

export function placementOwnerState(container) {
  return ownerState(sql=>readOnlyQuery(container,sql))
}

function ownerState(query) {
  const records = query(`
    SELECT JSON_ARRAY('workspace',revision,latest_version,active_version)
      FROM content_placement_workspace WHERE tenant_id='platform';
    SELECT JSON_ARRAY('edition',version_no,parent_version,content_version_id,title,status,
      item_count,payload_hash,SHA2(items_payload,256)) FROM content_placement_edition
      WHERE tenant_id='platform' AND source_code='LOCAL_SYNTHETIC' ORDER BY version_no DESC;
    SELECT JSON_ARRAY('legacy',placement_item_id,SHA2(JSON_ARRAY(bank_code,dimension,display_order,item_code,
      item_type,stem,options_json,answer_rule_json,question_type,scoring_version,max_score,content_version_id,
      content_code,copyright_status,rights_allows_learning+0,status),256))
      FROM content_placement_item WHERE tenant_id='platform' AND content_version_id=266100
      ORDER BY placement_item_id;
    SELECT JSON_ARRAY('action',revision,version_no,operation,result_status,active_version,request_key_hash,request_hash)
      FROM content_placement_action WHERE tenant_id='platform' ORDER BY revision DESC;`);
  const select = kind => records.filter(r => r[0] === kind).map(r => r.slice(1));
  const rows = select('workspace');
  assert(rows.length === 1 && rows[0].every(n => Number.isSafeInteger(n) && n >= 0), 'Invalid owner workspace');
  const [[revision, latest, activeVersion]] = rows;
  const legacy = select('legacy');
  assert(legacy.length === 10, 'Original bank has changed');
  const editions = select('edition').map(([version, parent, contentId, title, status, itemCount, payloadHash, storedHash]) =>
    ({ version, parent, contentId, title, status, itemCount, payloadHash, storedHash }));
  const actions = select('action');
  assert(editions.length === latest && actions.length === revision, 'Incomplete owner history');
  return { revision, latest, activeVersion, legacy, editions, actions };
}

const adminIndex = ({ version, title, status, itemCount }) => ({ version, title, status, itemCount });

// Compare the authoritative workspace and immutable payload hashes. The client never
// supplies a tenant, an owner, a nonzero parent, or an operation other than SAVE.
function verifyWorkspace(view, state) {
  assert(view?.revision === state.revision && view.activeVersion === state.activeVersion &&
    isDeepStrictEqual(view.editions, state.editions.map(adminIndex)), 'Workspace snapshot changed');
  const selected = view.selected;
  if (!selected) {
    assert(!state.latest, 'Missing selected edition');
    return;
  }
  const original = state.editions.find(row => row.version === selected.version);
  assert(original && selected.source === source && Array.isArray(selected.items) &&
    selected.items.length === original.itemCount && isDeepStrictEqual(adminIndex(selected), adminIndex(original)) &&
    placementHash({ items: selected.items }) === original.payloadHash, 'Owner payload mismatch');
}

function sameQuestions(items) {
  const compare = field => (a, b) => a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0;
  return placementHash({ items: items.map(item => ({ ...item, options: [...item.options].sort(compare('optionId')) }))
    .sort(compare('code')) });
}

async function inspectWorkspace(editions, port, state) {
  const view = await port.get();
  verifyWorkspace(view, state);
  assert((view.selected?.version ?? 0) === state.latest, 'Unexpected workspace head');
  const wanted = new Map(editions.map((draft, i) => [sameQuestions(draft.items), i]));
  const present = new Map();
  for (const row of state.editions) {
    const reserved = row.title.startsWith(prefix);
    if (!reserved && !editions.some(d => d.items.length === row.itemCount)) continue;
    const read = row.version === state.latest ? view : await port.get(row.version);
    verifyWorkspace(read, state);
    assert(read.selected?.version === row.version, 'Wrong edition returned');
    const index = wanted.get(sameQuestions(read.selected.items));
    if (reserved) assert(index !== undefined && row.title === editions[index].title, 'Conflicting reserved title');
    if (index !== undefined && !present.has(index)) present.set(index, row);
  }
  return present;
}

function verifyAppend(before, after, edition, request, key, receipt) {
  const version = before.latest + 1;
  const nextRevision = before.revision + 1;
  const [first, ...previous] = after.editions;
  assert(after.activeVersion === before.activeVersion && isDeepStrictEqual(before.legacy, after.legacy) &&
    isDeepStrictEqual(previous, before.editions) && isDeepStrictEqual(after.actions.slice(1), before.actions),
  'Old versions, active pointer or audit log changed');
  assert(after.revision === nextRevision && after.latest === version && first?.version === version &&
    first.title === edition.title && first.status === 'DRAFT' && first.parent === 0 &&
    first.itemCount === edition.items.length && first.payloadHash === placementHash({ items: edition.items }),
  'Unexpected new owner draft');
  assert(isDeepStrictEqual(receipt, { revision: nextRevision, version, activeVersion: before.activeVersion, status: 'DRAFT' }),
    'Receipt does not match append');
  assert(isDeepStrictEqual(after.actions[0], [nextRevision, version, 'SAVE', 'DRAFT', before.activeVersion,
    placementHash({ key }), placementHash(request)]), 'Missing or mismatched SAVE audit');
}

export async function reconcilePool(plan, port, mode, confirmed) {
  const writing = mode === 'save-drafts';
  assert(writing || mode === 'preflight' || mode === 'verify', 'Unknown operation');
  const { editions, proof, signature } = plan;
  assert(editionInputMatches(editions, proof) && hash(proof) === signature &&
    (!writing || signature === confirmed), 'Stale or mismatched pool');
  const initial = port.state();
  const found = await inspectWorkspace(editions, port, initial);
  let state = initial;
  let created = 0;
  if (writing) {
    for (const [index, edition] of editions.entries()) {
      if (found.has(index)) continue;
      assert(hash(editions) === proof.inputDigest, 'Placement input changed');
      const request = { ...edition, action: 'SAVE', version: 0, expectedRevision: state.revision };
      const key = 'placement26-' + placementHash({ items: edition.items });
      const receipt = await port.save(request, key);
      const after = port.state();
      verifyAppend(state, after, edition, request, key, receipt);
      const view = await port.get(receipt.version);
      verifyWorkspace(view, after);
      assert(view.selected.version === receipt.version && isDeepStrictEqual(view.selected.items, edition.items),
        'Editor readback differs from the local draft');
      created++;
      state = after;
    }
  }
  const final = port.state();
  assert(isDeepStrictEqual(final, state), 'Workspace changed before final check');
  const present = created ? await inspectWorkspace(editions, port, final) : found;
  assert(present.size === found.size + created && (mode === 'preflight' || present.size === editions.length),
    'Pool is incomplete');
  return { mode, created, skipped: found.size, pending: editions.length - present.size,
    versionBefore: initial.latest, versionAfter: final.latest,
    revisionBefore: initial.revision, revisionAfter: final.revision, activeVersion: final.activeVersion,
    legacyItems: final.legacy.length, legacyDigest: hash(final.legacy), historyPreserved: true,
    editions: editions.map((d, index) => {
      const existing = present.get(index);
      return { ordinal: index + 1, total: d.items.length, version: existing?.version, status: existing?.status,
        payloadHash: existing?.payloadHash ?? placementHash({ items: d.items }) };
    }) };
}

function editionInputMatches(editions, proof) {
  const expected = localPlacementPool();
  return proof.kind === 'local-placement-drafts' && proof.source === source && proof.allowsLearning === false &&
    proof.calibration === 'PENDING' && proof.inputDigest === expected.summary.digest &&
    hash(editions) === proof.inputDigest && isDeepStrictEqual(editions, expected.editions);
}

function requireExistingActors() {
  const dir = join(runtime, 'local-accounts');
  safeDirectory(dir);
  for (const name of ['editor', 'placement-versions']) for (const suffix of ['.registered', '.json']) {
    const info = lstatSync(join(dir, name + suffix));
    assert(info.isFile() && info.nlink === 1 && info.size < 4096, 'Expected an existing local synthetic account');
  }
}

async function authorize(editor, other) {
  const permission = ['admin.content.read', 'admin.content.write', 'content:write'];
  const deny = async status => {
    const body = await other.call('GET', route, undefined, [status]);
    assert(!/"(?:editions|selected|items|correctOption|explanation|skill)"\s*:/.test(JSON.stringify(body) ?? ''),
      'Unexpected editorial data in denied response');
  };
  await deny(401);
  await other.start('placement-versions');
  const plain = await other.call('GET', '/iam/principal/me');
  assert(plain.status === 'ACTIVE' && plain.consentState?.accepted === true &&
    permission.every(p => !plain.permissions.includes(p)), 'Expected ordinary local learner');
  await deny(403);
  await editor.start('editor');
  const actor = await editor.call('GET', '/iam/principal/me');
  assert(actor.status === 'ACTIVE' && actor.consentState?.accepted === true &&
    actor.principalId && actor.principalId !== plain.principalId &&
    permission.every(p => actor.permissions.includes(p)), 'Editor permission check failed');
}

async function exchange(editor, ...args) {
  for (let attempt = 0; ; attempt++) {
    const start = editor.calls.length;
    try {
      return await editor.call(...args);
    } catch (error) {
      if (attempt >= 2) throw error;
      const status = editor.calls[start]?.status;
      if (status === 429) await wait(61000);
      else if (status === 401) await editor.call('POST', '/auth/token/refresh');
      else if (status !== undefined || !['TypeError', 'TimeoutError'].includes(error.name)) throw error;
      // Only retry the original request, including its exact idempotency key and revision.
    }
  }
}

export async function executePlacementDrafts(args) {
  const { mode, signature: confirmed } = parsePoolArgs(args);
  const plan = placementPoolPlan();
  const { proof, signature, summary } = plan;
  const base = { total: summary.total, textScripts: summary.textScripts, ...proof, signature };
  if (mode === 'offline') return { mode, ...base, connected: false };
  const marker = join(preflight, 'placement-pool-' + signature + '.json');
  if (mode === 'save-drafts') {
    assert(signature === confirmed && existsSync(marker) && isDeepStrictEqual(readProof(marker), proof),
      'Use a current verified preflight signature');
  }
  assert(!process.env.PHRASESTAR_REHEARSAL_ID && gatewayOrigin === 'http://127.0.0.1:18070' &&
    iamOrigin === 'https://127.0.0.1:18087', 'Only the local acceptance stack is supported');
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  assert(mysql?.healthy, 'Managed MySQL unavailable');
  const query = sql => readOnlyQuery(mysql.id, sql);
  const verified = verifyOwnerSources(query, plan.packs);
  requireExistingActors();
  const editor = localClient(), learner = localClient();
  let result;
  try {
    await authorize(editor, learner);
    const io = {
      state: () => ownerState(query),
      get: version => exchange(editor, 'GET', route + (version ? '?version=' + version : '')),
      save: (request, key) => {
        assert(mode === 'save-drafts' && request.action === 'SAVE' && request.source === source &&
          request.version === 0 && request.title.startsWith(prefix), 'Unexpected operation');
        return exchange(editor, 'POST', route, request, [200], key);
      },
    };
    assert(placementPoolPlan().signature === signature, 'Sources changed during verification');
    result = await reconcilePool(plan, io, mode, confirmed);
  } finally {
    const closed = await Promise.allSettled([editor.finish(), learner.finish()]);
    assert(closed.every(r => r.status === 'fulfilled'), 'Local sign-out failed');
  }
  if (mode === 'preflight') {
    if (!existsSync(marker)) writeFileSync(marker, JSON.stringify(proof) + '\n', { flag: 'wx', mode: 0o600 });
    assert(isDeepStrictEqual(readProof(marker), proof), 'Preflight record mismatch');
  }
  return { ...base, ...verified, ...result, anonymousRead: 401, learnerRead: 403, connected: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify({ result: 'PASS', ...await executePlacementDrafts(process.argv.slice(2)) }));
  } catch (error) {
    const line = error.stack?.split('\n').find(s => s.includes('local-placement-pool-drafts.mjs:'))
      ?.match(/mjs:(\d+)/)?.[1];
    const reason = /^(?:Unverified intake: [a-z0-9-]+|Owner source mismatch: [A-Z0-9-]+|Use a current verified preflight signature|(?:GET|POST) \/[a-z0-9/?=-]+ HTTP \d{3})$/.test(error.message)
      ? error.message : undefined;
    console.error(JSON.stringify({ result: 'FAIL', error: error.name, line, reason }));
    process.exitCode = 1;
  }
}

