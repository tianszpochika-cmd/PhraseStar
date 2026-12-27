// R1-070…090. Four synthetic actors, never change editorial drafts or the default IAM roles.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { gatewayOrigin } from './local-iam.mjs';
import { localClient } from './local-learner.mjs';
import { checkDocker, containers, run, preparePrivateDirectory, withLifecycleLock } from './windows/local.mjs';
import { courseActors as fixtures, grantCourseRole, verifyActors } from './local-course-roles.mjs';
import { verifyPublications } from '../content/local-publication-audit.mjs';
import { workbooks } from '../content/practice-workbooks.mjs';
import { practiceUnits, workbookPracticeUnits, localSource, localLicense } from '../content/local-practice-units.mjs';
import { checkedWorkbooks } from '../content/reviewed-intake.mjs';
import { attach, workbookExplanations } from '../content/local-course-explanations.mjs';
import { localCatalog } from '../content/catalog-readback.mjs';

const [mode, limit = '1', ...rest] = process.argv.slice(2);
const lifecycle = mode === '--lifecycle' && process.argv.length === 3;
const rolesOnly = ['--verify-publications','--recover-actors'].includes(mode) && process.argv.length===3;
const workbook = mode === '--trial-workbooks' && !rest.length &&
  /^[abc][12]-\d{2}(?:,[abc][12]-\d{2}){0,9}$/.test(limit);
assert.ok(lifecycle || workbook || rolesOnly || (mode === '--publish-synthetic' && !rest.length && /^[1-9][0-9]?$/.test(limit) && +limit <= 90),
  'Use --lifecycle, --publish-synthetic 1..90, --trial-workbooks, --verify-publications or --recover-actors only on the local acceptance stack.');
assert.equal(gatewayOrigin, 'http://127.0.0.1:18070');
checkDocker();
const mysql = containers(['mysql']).mysql;
assert.ok(mysql?.healthy);
const sql = (schema,input) => run('docker',['exec','-i',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 ' + schema], {input});
const actors = [];
const path = '/admin/content-commands';
const hash = body => createHash('sha256').update(JSON.stringify(body)).digest('hex');
const pack = workbook ? checkedWorkbooks(limit.split(',')) : undefined;
const drafts = workbook ? workbookPracticeUnits(pack) : practiceUnits().slice(0, +limit);
const notes = workbook ? workbookExplanations(pack) : undefined;
if (workbook) assert.ok(drafts.length && drafts.every(d=>/^lab\.practice\.workbook\.[abc][12]\.[1-9][0-9]?$/.test(d.contentCode)));
let step = 'prepare';
let current;
let completed = 0;
const granted = [];
// IAM fixture setup only. Bind both the authenticated subject and the reserved local identifier.
// The content facts themselves are written exclusively by B9 commands through the gateway.
async function prepare([alias, permission]) {
  const client = localClient();
  await client.start(alias);
  await client.qualify();
  const {principalId} = await client.call('GET','/iam/principal/me');
  await client.finish();
  grantCourseRole(sql,granted,alias,permission,principalId);
  await client.start(alias);
  actors.push(client);
}
async function send(actor, body) {
  current = actors[actor];
  step = body.command;
  const key = 'synthetic-' + hash(body).slice(0,40);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const receipt = await current.call('POST',path,body,[202],key);
      assert.equal(receipt.command, step);
      assert.equal(receipt.contentCode, body.contentCode);
      if (step === 'VALIDATE_DRAFT') assert.equal(receipt.validationReport?.passed,true);
      return receipt;
    } catch (error) {
      const status = current.calls.at(-1)?.status;
      if (attempt === 2 || ![429,401].includes(status)) throw error;
      if (status === 429) await wait(61000);
      else await current.call('POST','/auth/token/refresh');
    }
  }
}
function readback(draft) {
  const code = draft.contentCode;
  const rows = sql('content_service', `SELECT JSON_ARRAY(v.status, v.version_no, v.rights_source_code,
    v.rights_license_code, v.first_reviewer IS NOT NULL, v.final_reviewer IS NOT NULL,
    d.current_published_version_id = v.content_version_id, v.copyright_status,
    JSON_LENGTH(v.payload_json, '$.gradableQuestions'), COALESCE(v.authorization_evidence_ref,v.rights_proposed_evidence_ref))
    FROM content_definition d JOIN content_version v ON d.content_id=v.content_id
    WHERE d.tenant_id='platform' AND d.content_code='${code}';`);
  if (!rows) return;
  assert.ok(!rows.includes('\n'), 'Manual version change requires inspection');
  const [status, version, source, license, first, last, live, rights, size, evidence] = JSON.parse(rows);
  assert.ok(version === 1 && source === localSource && license === localLicense &&
    size === (workbook ? draft.content.gradableQuestions.length : 21)
      && evidence === draft.content.authorizationEvidenceRef, 'Unexpected existing fixture');
  if (status === 'PUBLISHED') assert.ok(live && rights === 'ACTIVE' && first && last);
  return {status, first, last};
}

async function exerciseLifecycle() {
  // Never unpublish an existing lesson, even on a second run.
  const contentCode = 'lab.lifecycle.' + randomUUID().replaceAll('-','');
  const content = { ...drafts[0].content, sourceCode:'LOCAL-SYNTHETIC-LIFECYCLE',
    title:'【本地合成】发布回退检查', summary:'Local synthetic publication exercise' };
  const student = localClient();
  const epochs = [];
  const command = (command,targetVersionNumber,extra={}) => ({command,contentCode,targetVersionNumber,...extra});
  async function publish(number) {
    await send(0,command('VALIDATE_DRAFT',number));
    await send(0,command('SUBMIT_REVIEW',number));
    const review = { reviewDecision:'APPROVED',reviewNote:'Automated test only. No human review.' };
    await send(1,command('REVIEW_FIRST',number,review));
    await send(2,command('REVIEW_FINAL',number,review));
    return send(3,command('PUBLISH',number,{reasonCode:'LOCAL_SYNTHETIC_ONLY'}));
  }
  async function verify(receipt) {
    step='verify-published';
    const publicView = await student.call('GET','/public/content/'+contentCode);
    const learner = await student.call('GET','/content/learner/'+contentCode);
    for (const view of [publicView, learner.content]) {
      assert.equal(view.contentVersionId,receipt.contentVersionId);
      assert.equal(view.contentEpoch,publicView.contentEpoch);
      assert.ok(!/correctOption|answerRule|readingRuleSeal|gradableQuestions/.test(JSON.stringify(view)));
    }
    epochs.push([learner.contentEpoch,publicView.contentEpoch]);
    const count = sql('content_service', "SELECT COUNT(*) FROM content_public_projection " +
      "WHERE content_id='" + contentCode + "' AND content_version_id=" + Number(receipt.contentVersionId) + ";");
    assert.equal(count,'2');
  }
  try {
    await student.start('course-lifecycle');
    await student.qualify();
    for (const fixture of fixtures) await prepare(fixture);
    await send(0,{command:'CREATE_DRAFT',contentCode,content,expectedStateVersion:0});
    await student.call('POST',path,command('PUBLISH',1),[403]);
    const first = await publish(1);
    await verify(first);
    const {gradableQuestions,readingArticle,...base} = content;
    const next = {...base, title:content.title + ' v2',summary:'Updated synthetic revision',preserveSealedMaterial:true};
    await send(0,command('SAVE_DRAFT',1,{content:next,expectedStateVersion:first.stateVersion}));
    await verify(first);
    const second = await publish(2);
    assert.notEqual(first.contentVersionId,second.contentVersionId);
    await verify(second);
    const rollback = await send(3,command('ROLLBACK',1,{reasonCode:'LOCAL_SYNTHETIC_ONLY'}));
    assert.equal(rollback.contentVersionId, first.contentVersionId);
    await verify(rollback);
    await send(3,command('UNPUBLISH',1,{reasonCode:'LOCAL_SYNTHETIC_ONLY'}));
    step='verify-unpublished';
    for (const prefix of ['/public/content/','/content/learner/']) {
      await student.call('GET',prefix+contentCode,undefined,[404,410]);
      const list = await localCatalog(student,prefix+'catalog?contentLocale=en-US&pageSize=100');
      assert.ok(!JSON.stringify(list).includes(contentCode));
    }
    assert.equal(sql('content_service',"SELECT COUNT(*) FROM content_public_projection WHERE content_id='" + contentCode + "';"),'0');
    assert.equal(sql('content_service',"SELECT COUNT(*) FROM content_version WHERE content_id='" + contentCode +
      "' AND JSON_LENGTH(payload_json,'$.gradableQuestions')=21;"),'2');
    step='verify-epoch';
    assert.ok(epochs.every(([top,inner])=>top===inner) && epochs[0][1]===epochs[1][1]
      && epochs[2][1]>epochs[1][1] && epochs[3][1]>epochs[2][1], 'learner content epoch mismatch');
    return {result:'PASS',mode:'LOCAL_LIFECYCLE',versions:2,epochs,withdrawn:true};
  } finally { await student.finish(); }
}

await withLifecycleLock(async()=>{
let outcome;
try {
  preparePrivateDirectory();
  const cleanup=verifyActors(sql,{recover:mode==='--recover-actors',requireAll:rolesOnly});
  if(rolesOnly) {
    const checked=mode==='--verify-publications'
      ? verifyPublications(mysql.id,[...practiceUnits(),...workbookPracticeUnits(workbooks())]):{};
    console.log(JSON.stringify({result:'PASS',mode,...cleanup,...checked}));
    return;
  }
  if (lifecycle) outcome=await exerciseLifecycle();
  for (const draft of lifecycle ? [] : drafts) {
    const existing = readback(draft);
    if (existing?.status === 'PUBLISHED') { completed++; continue; }
    if (!actors.length) for (const fixture of fixtures) await prepare(fixture);
    const {contentCode} = draft;
    const command = (command,opts) => ({command,contentCode,targetVersionNumber:1,...opts});
    const review = { reviewDecision: 'APPROVED', reviewNote: 'Automated synthetic fixture only. No human review.' };
    if (!existing) await send(0,draft);
    if (!existing || existing.status === 'DRAFT') {
      await send(0,command('VALIDATE_DRAFT'));
      await send(0,command('SUBMIT_REVIEW'));
    }
    if (!existing?.first) await send(1,command('REVIEW_FIRST',review));
    if (!existing?.last) await send(2,command('REVIEW_FINAL',review));
    await send(3,command('PUBLISH',{reasonCode:'LOCAL_SYNTHETIC_ONLY'}));
    step = 'readback';
    assert.equal(readback(draft)?.status,'PUBLISHED');
    completed++;
    if (completed % 5 === 0) console.log(JSON.stringify({completed}));
  }
  if (!lifecycle)verifyPublications(mysql.id,drafts);
  if (workbook) {
    step='verify-and-attach';
    assert.equal(completed,drafts.length);
    const receipt=await attach(notes,notes.length);
    assert.equal(receipt.units,notes.length);
    assert.equal(receipt.items,drafts.reduce((n,d)=>n+d.content.gradableQuestions.length,0));
    outcome={result:'PASS',scope:'LOCAL_SYNTHETIC_WORKBOOK',files:limit,completed,receipt};
  } else if (!lifecycle) outcome={result:'PASS', scope:'LOCAL_SYNTHETIC_ONLY', completed};
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',completed,step,status:current?.calls.at(-1)?.status,
    code:current?.calls.at(-1)?.code,reason:error.name,line:error.stack?.split('\n').find(l=>l.includes('local-course-release.mjs:'))}));
  process.exitCode=1;
} finally {
  const results = await Promise.allSettled([...granted.map(async remove=>remove()), ...actors.map(client=>client.finish())]);
  if (results.some(r=>r.status==='rejected')) {
    console.error('Fixture cleanup was incomplete. Inspect the four local course actors before retrying.');
    process.exitCode=1;
  }
}
if(outcome&&!process.exitCode) {
  const cleanup=verifyActors(sql,{requireAll:true});
  console.log(JSON.stringify({...outcome,actorsChecked:cleanup.verified}));
}
});
