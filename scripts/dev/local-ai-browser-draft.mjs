// L44-02. The only write is the authenticated editor's explicit browser action.
// Independent SQL checks select counts and SHA-256 values, never the private body.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gatewayOrigin } from './local-iam.mjs';
import { checkDocker, containers, run } from './windows/local.mjs';
import { canonicalLikeContentService } from '../content/prepare-phase1-english-units.mjs';
import { localClient } from './local-learner.mjs';

const hash = value => createHash('sha256').update(String(value)).digest('hex');
const route = gatewayOrigin + '/api/v1/admin/content-commands';
const source = 'LOCAL-EN-AI-V1';
const codePattern = /^lab\.ai\.reading\.[0-9a-f]{32}$/;
const total = "SELECT COUNT(*) FROM content_definition d JOIN content_version v ON v.content_id=d.content_id WHERE d.tenant_id='platform' AND v.rights_source_code='LOCAL-EN-AI-V1';";

function reader() {
  checkDocker();
  const db = containers(['mysql']).mysql;
  assert(db?.healthy && db.running && gatewayOrigin === 'http://127.0.0.1:18070');
  return statement => run('docker', ['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root -N -B --default-character-set=utf8mb4 content_service'],
    { input: 'START TRANSACTION READ ONLY;\n' + statement + '\nCOMMIT;' });
}

export function expectedFields(input) {
  const command = input.content;
  assert(codePattern.test(input.contentCode) && input.command === 'CREATE_DRAFT' && input.expectedStateVersion === 0);
  assert(command.sourceCode === source && command.licenseCode === 'PENDING-REVIEW' && !command.allowsLearning
    && !command.authorizationEvidenceRef && !command.permittedChannels && command.contentType === 'COURSE_UNIT');
  const { summary, contentLocale, targetLevel, items, readingArticle, gradableQuestions } = command;
  assert.equal(command.contentHash, hash(canonicalLikeContentService({
    summary, contentLocale, targetLevel, items, readingArticle, gradableQuestions,
  })));
  assert(items.length === 1 && items[0].itemType === 'VOCABULARY');
  assert(!/correctOption|answerRule|answerIndex|readingRuleSeal|gradableQuestions|readingArticle/.test(JSON.stringify(items)));
  const details = items[0].definition;
  assert(details.origin.model === 'qwen4-35b-a3b-local' && /^[0-9a-f]{64}$/.test(details.origin.sourceDigest));
  assert.equal(input.contentCode, 'lab.ai.reading.' + details.origin.sourceDigest.slice(0,32));
  assert(readingArticle.blocks.length === 2 && gradableQuestions.length === 1 && gradableQuestions[0].options.length === 3);
  const question = gradableQuestions[0];
  const fields = {
    'readingArticle.title':command.title, 'readingArticle.articleId':readingArticle.articleId,
    'readingArticle.cefrLevel':targetLevel, 'items[0].definition.headword':details.headword,
    'items[0].definition.meaningCn':details.meaningCn, 'items[0].definition.example.en':details.example.en,
    'items[0].definition.example.cn':details.example.cn, 'items[0].definition.origin.model':details.origin.model,
    'items[0].definition.origin.sourceDigest':details.origin.sourceDigest,
    'items[0].definition.origin.promptVersion':details.origin.promptVersion,
    'items[0].definition.origin.explanationDigest':details.origin.explanationDigest,
    'gradableQuestions[0].itemId':question.itemId, 'gradableQuestions[0].stem':question.stem,
    'gradableQuestions[0].answerRule.correctOption':question.answerRule.correctOption,
    'gradableQuestions[0].evidenceBlockId':question.evidenceBlockId,
  };
  readingArticle.blocks.forEach((block,index) => {
    fields['readingArticle.blocks[' + index + '].text'] = block.text;
    fields['readingArticle.blocks[' + index + '].translation'] = block.translation;
  });
  question.options.forEach((option,index) => {
    fields['gradableQuestions[0].options[' + index + '].label'] = option.label;
    fields['gradableQuestions[0].options[' + index + '].optionId'] = option.optionId;
  });
  return fields;
}

function validateOwner(read, body, row) {
  const fields = expectedFields(body);
  const paths = Object.keys(fields).map(key =>
    "SHA2(JSON_UNQUOTE(JSON_EXTRACT(v.payload_json, '$." + key + "')),256)");
  const result = read("SELECT JSON_ARRAY(v.status,v.version_no,v.copyright_status,v.rights_allows_learning+0," +
    "JSON_LENGTH(v.payload_json,'$.readingArticle.blocks'),JSON_LENGTH(v.payload_json,'$.gradableQuestions')," +
    "(SELECT COUNT(*) FROM content_public_projection p WHERE p.content_id=d.content_id)," + paths.join(',') +
    ") FROM content_definition d JOIN content_version v ON d.content_id=v.content_id WHERE d.tenant_id='platform' " +
    "AND d.content_code='" + body.contentCode + "' AND v.rights_source_code='LOCAL-EN-AI-V1' " +
    "AND v.rights_license_code='PENDING-REVIEW';");
  assert.equal(read(total), '1');
  const facts = JSON.parse(result);
  assert.deepEqual(facts.slice(0,7), ['DRAFT',1,'PENDING',0,2,1,0]);
  const expected = Object.values(fields).map(hash);
  assert.deepEqual(facts.slice(7), expected);
  row.owner = { draftCount:1, version:1, fields:expected.length, digest:hash(expected.join('')),
    rights:'PENDING', allowsLearning:false, projections:0 };
}

function ownerDigest(read, code) {
  assert(codePattern.test(code));
  const record = read("SELECT JSON_ARRAY(v.version_no,v.status,v.copyright_status,v.rights_allows_learning+0," +
    "(SELECT COUNT(*) FROM content_public_projection p WHERE p.content_id=d.content_id),SHA2(v.payload_json,256)," +
    "SHA2(v.payload_hash,256)) FROM content_definition d JOIN content_version v ON v.content_id=d.content_id " +
    "WHERE d.tenant_id='platform' AND d.content_code='" + code + "' AND v.rights_source_code='LOCAL-EN-AI-V1' " +
    "AND v.rights_license_code='PENDING-REVIEW';");
  const data = JSON.parse(record);
  assert.deepEqual(data.slice(0,5), [1,'DRAFT','PENDING',0,0]);
  return hash(record);
}

export async function saveSyntheticDraft(page, lab, alias, row, output, mode, code) {
  row.step = 'owner-precondition';
  const read = reader();
  assert.equal(alias, 'editor');
  const fresh = mode === '--draft-once';
  const initial = fresh ? '0' : '1';
  assert.equal(read(total), initial, 'Expected exactly the authorized draft count.');
  if (!fresh) {
    row.code = code;
    row.before = ownerDigest(read, code);
    row.step = 'owner-lookup';
    await lab.locator('[data-ai-lookup] input, input[data-ai-lookup]').first().fill(code);
    const [lookup] = await Promise.all([
      page.waitForResponse(r => r.url() === route + '/' + code && r.request().method() === 'GET'),
      lab.locator('[data-ai-check-owner]').click(),
    ]);
    assert(lookup.ok());
    const draft = (await lookup.json()).data.editorDraft;
    assert(draft.versionNumber === 1 && draft.status === 'DRAFT' && draft.sourceCode === source &&
      draft.licenseCode === 'PENDING-REVIEW' && !draft.allowsLearning && !draft.publishedVersionNumber);
    assert(!/gradableQuestions|readingArticle|readingRuleSeal|answerRule|correctOption/.test(JSON.stringify(draft.payload)));
    await lab.locator('[data-ai-owner-summary]').waitFor();
    row.privateFieldsWithheld = true;
    if (mode === '--draft-read') {
      assert.equal(ownerDigest(read, code), row.before);
      row.unchanged = row.passed = !row.errors && !row.blocked;
      delete row.step;
      return;
    }
  }
  let prepared = false, posted;
  await page.route(route, async intercepted => {
    const request = intercepted.request();
    if (request.method() !== 'POST') return intercepted.fallback();
    if (!prepared || posted) return intercepted.abort();
    const payload = request.postDataJSON();
    try {
      expectedFields(payload);
      if (!fresh) assert.equal(payload.contentCode, code);
    } catch { return intercepted.abort(); }
    posted = payload;
    return intercepted.continue();
  });
  if (fresh) {
    row.step = 'generate';
    await lab.locator('textarea').fill('A librarian brings a red umbrella to the outdoor book sale before rain starts.');
    await lab.locator('[data-ai-submit]').click();
  } else {
    row.step = 'open-original';
    const open = lab.locator('[data-ai-reopen]');
    assert.equal(await open.count(), 1);
    await open.click();
  }
  const answer = lab.locator('[data-ai-answer]');
  await answer.or(lab.locator('[role=alert]')).first().waitFor({timeout:195000});
  assert(await answer.isVisible());
  row.step = 'preflight';
  await lab.locator('[data-ai-preflight]').click();
  await lab.locator('[data-ai-prepared]').or(lab.locator('[role=alert]')).first().waitFor();
  assert(await lab.locator('[data-ai-prepared]').isVisible());
  assert(!posted && read(total) === initial);
  if (!fresh) assert((await lab.locator('[data-ai-prepared]').innerText()).includes(code));
  row.preflightWithoutWrite = true;
  await answer.screenshot({path:join(output,'pending-candidate.png'), animations:'disabled'});
  row.step = 'create-only';
  prepared = true;
  const [receipt] = await Promise.all([
    page.waitForResponse(r => r.url() === route && r.request().method() === 'POST'),
    lab.locator('[data-ai-store]').click(),
  ]);
  row.status = receipt.status();
  assert(posted && receipt.status() === 202);
  row.code = posted.contentCode;
  row.step = 'owner-readback';
  validateOwner(read, posted, row);
  await lab.locator('[data-ai-stored]').or(lab.locator('[role=alert]')).first().waitFor();
  assert((await lab.locator('[data-ai-stored]').innerText()).includes(row.code));
  await answer.screenshot({path:join(output,'stored-candidate.png'), animations:'disabled'});
  if (!fresh) {
    row.step = 'permission-boundary';
    const denied = await fetch(route + '/' + code, {redirect:'error'});
    assert.equal(denied.status,401);
    const student = localClient();
    try {
      await student.start('learner45');
      await student.call('GET', '/admin/content-commands/' + code, undefined, [403]);
      await student.call('POST', '/admin/content-commands', posted, [403]);
    } finally { await student.finish(); }
    row.anonymous = 401;
    row.learnerRead = row.learnerWrite = 403;
    assert.equal(ownerDigest(read, code), row.before);
    assert.equal(read(total), '1');
    row.unchanged = true;
  }
  row.passed = !row.errors && !row.blocked;
  delete row.step;
}
