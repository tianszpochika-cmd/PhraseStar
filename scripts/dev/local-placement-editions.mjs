// R1-018/021/025. Synthetic local editions only. No credentials or answer keys in CLI output.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { buildCurriculum } from '../content/local-curriculum.mjs';
import { gatewayOrigin, iamOrigin } from './local-iam.mjs';
import { localClient } from './local-learner.mjs';
import { checkDocker, containers, run } from './windows/local.mjs';

const route = '/admin/content-commands/placement/editions';
const placement = '/assessment/placement/sessions';
const label = '【本地合成】定级题集 A1–B1';
const skills = {
  A1: ['近义动词', '重量反义词', '学习用品', '单数主语与 be', '一般现在时', '可数名词复数',
    '按日期查找营业时间', '交通方式与行程顺序', '文字脚本中的指令', '文字脚本中的价格'],
  A2: ['温度变化', '归还物品', '空间与容量', '一般过去时', '不可数名词的数量', '比较级',
    '临时通知与日期', '人物与替代关系', '文字脚本中的延误', '文字脚本中的购物请求'],
  B1: ['活动改期', '方案比较', '澄清说明', '真实条件句', '现在完成时', '过去时被动语态',
    '因果推断', '时间限制与路线', '文字脚本中的动机', '文字脚本中的先后顺序'],
};

// Imported by local acceptance tooling only. No database access or HTTP requests on import.
export function syntheticEdition() {
  const items = buildCurriculum().placement.flatMap(paper => {
    assert.equal(paper.questions.length, 10);
    return paper.questions.map((question, index) => {
      const {id: code, level, dimension, stem, options, answerRule, explanation, transcript} = question;
      const listening = dimension === 'LISTENING';
      if (listening) assert.ok(transcript && question.status === 'UNMEASURED' && !question.audioAssetId);
      assert.ok(skills[level]?.[index] && options.some(option => option.optionId === answerRule.correctOption));
      return {code, level, dimension, skill: skills[level][index],
        stem: listening ? '【文字脚本演练，不测听辨】' + transcript + '\n' + stem : stem,
        options, correctOption: answerRule.correctOption, explanation};
    });
  });
  assert.equal(items.length,30);
  assert.equal(new Set(items.map(item => item.code)).size,30);
  assert.equal(new Set(items.map(item => item.stem)).size,30);
  assert.equal(items.filter(item => item.dimension === 'LISTENING').length,6);
  return {title:label, source:'LOCAL_SYNTHETIC', items};
}

// L36: contextual affinity only. No changes to the level, scoring, transcript
// status or content rights. The first item in a triplet is not a default goal.
export function targetedEdition() {
  const foundation='FOUNDATION',work='WORKPLACE_DAILY',cet='COLLEGE_CET',academic='POSTGRADUATE_ENGLISH';
  const byLevel={
    // In order: three vocabulary, three grammar, two reading and two script exercises.
    A1:[foundation,cet,work, foundation,work,cet, work,foundation, work,foundation],
    A2:[foundation,academic,work, work,foundation,cet, academic,cet, work,foundation],
    B1:[work,academic,cet, cet,work,academic, academic,cet, cet,work],
  };
  const copy=syntheticEdition();
  copy.title+=' · 目标分层';
  for (const [i,item] of copy.items.entries()){
    assert.equal(item.skill,skills[item.level][i%10]);
    item.goalCode=byLevel[item.level][i%10];
  }
  return copy;
}

// No compensation on an ambiguous timeout or if another editor has moved the head.
export function canRestoreTrial(view, target, known, temporary) {
  if(!target||!known||!temporary.size||view.revision!==known.revision||
      view.activeVersion!==known.activeVersion||view.activeVersion===target)return false;
  const previous=view.editions.find(e=>e.version===target);
  if(previous?.title!==targetedEdition().title||previous.status!=='ARCHIVED')return false;
  if(view.activeVersion===0)return known.status==='WITHDRAWN'&&temporary.has(known.version);
  return temporary.has(view.activeVersion)&&
    view.editions.some(e=>e.version===view.activeVersion&&e.status==='PUBLISHED');
}

function databaseFacts(mysql, version) {
  assert.ok(Number.isSafeInteger(version) && version > 0);
  const input = 'SELECT JSON_ARRAY(e.content_version_id,e.status,e.item_count,w.active_version,w.revision,' +
    '(SELECT COUNT(*) FROM content_placement_action a WHERE a.tenant_id=e.tenant_id AND a.version_no=e.version_no),' +
    '(SELECT COUNT(*) FROM content_placement_item WHERE content_version_id=266100)) ' +
    'FROM content_placement_edition e JOIN content_placement_workspace w ON e.tenant_id=w.tenant_id ' +
    "WHERE e.tenant_id='platform' AND e.source_code='LOCAL_SYNTHETIC' AND e.version_no=" + version + ';';
  return JSON.parse(run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 content_service'],{input}));
}

async function verify() {
  assert.deepEqual(process.argv.slice(2), ['--verify'], 'Use --verify on the local acceptance stack');
  assert.equal(gatewayOrigin, 'http://127.0.0.1:18070');
  assert.equal(iamOrigin, 'https://127.0.0.1:18087');
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  assert.ok(mysql?.healthy);
  const edition = syntheticEdition();
  let restoreTarget;
  let lastConfirmed;
  const temporary=new Set();
  const alternate = structuredClone(edition);
  alternate.title += ' · 换版验证';
  // Reverse option order without altering the answer IDs or editorial sources.
  for (const item of alternate.items) item.options.reverse();
  const editor = localClient();
  const learner = localClient();
  let stage = 'session';
  let revision;
  let last;
  async function request(client, method, path, body, statuses = [200], key = randomUUID()) {
    for (let attempt = 0; ; attempt++) {
      last = client;
      try {
        return await client.call(method,path,body,statuses,key);
      } catch (error) {
        const status = client.calls.at(-1)?.status;
        if (attempt >= 2 || ![401,429].includes(status)) throw error;
        if (status === 429) await wait(61000);
        else await client.call('POST','/auth/token/refresh');
      }
    }
  }
  const workspace = version => request(editor,'GET',route + (version ? '?version=' + version : ''));
  const post = (body, statuses, key) => request(editor,'POST',route,body,statuses,key);
  async function change(action,version,expectedStatus,fields = {},key) {
    stage = action;
    const body = {action,expectedRevision:revision,version,...fields};
    const result = await post(body,[200],key);
    assert.equal(result.revision,revision + 1);
    assert.equal(result.status,expectedStatus);
    if (action !== 'SAVE') assert.equal(result.version,version);
    if (expectedStatus === 'PUBLISHED') assert.equal(result.activeVersion,version);
    if (action === 'WITHDRAW') assert.equal(result.activeVersion,0);
    revision = result.revision;
    if(action==='SAVE')temporary.add(result.version);
    lastConfirmed=result;
    return result;
  }
  async function release(version) {
    await change('SUBMIT',version,'SUBMITTED');
    await change('APPROVE',version,'APPROVED');
    await change('PUBLISH',version,'PUBLISHED');
  }
  const checkPrivate = session => {
    assert.equal(session.items.length,10);
    assert.equal(new Set(session.items.map(q => q.itemId)).size,10);
    assert.deepEqual(['VOCABULARY','GRAMMAR','READING','LISTENING'].map(type =>
      session.items.filter(item => item.itemType === type).length),[3,3,2,2]);
    assert.doesNotMatch(JSON.stringify(session.items),/"(answerRule|answerOptionId|correctOption|explanation|skill)"/);
  };
  try {
    await editor.start('editor');
    await editor.qualify();
    await learner.start('placement-versions');
    await learner.qualify();
    stage = 'authorization';
    await request(learner,'GET',route,undefined,[403]);
    const initial = await workspace();
    revision = initial.revision;
    const tagged=targetedEdition();
    const existingTargets=initial.editions.filter(e=>e.title===tagged.title);
    if(existingTargets.length){
      assert.equal(existingTargets.length,1);
      assert.equal(existingTargets[0].version,initial.activeVersion,'Resolve prior tagged release before a new trial');
    }
    if (initial.activeVersion) {
      const {selected} = await workspace(initial.activeVersion);
      // The tagged release has a unique parent. Keep the two original
      // scratch editions distinct, then restore the prior active release.
      if(selected.title===tagged.title)restoreTarget=initial.activeVersion;
      const expected = restoreTarget?tagged:selected.title === label ? edition : alternate;
      assert.equal(selected.title,expected.title,'Another local edition is active');
      assert.equal(selected.source,edition.source);
      assert.deepEqual(selected.items,expected.items,'Another local edition is active');
    }
    const key = randomUUID();
    const original = {action:'SAVE',version:0,expectedRevision:revision,...edition};
    await request(learner,'POST',route,original,[403],key);
    stage = 'target';
    await request(learner,'GET','/learner/targets',undefined,[200,404]);
    if (learner.calls.at(-1).status === 404) {
      await request(learner,'PUT','/learner/targets',{expectedStateVersion:0,goalCode:'ZERO_BASIS',
        targetLevel:'A1',dailyQuotaMinutes:15,status:'ACTIVE'},[200,201]);
    }
    const saved = await change('SAVE',0,'DRAFT',edition,key);
    stage = 'replay-and-conflict';
    assert.deepEqual(await post(original,[200],key),saved);
    await post({...original,title:alternate.title},[409],key);
    await post(original,[409]);
    await post({action:'PUBLISH',version:saved.version,expectedRevision:revision},[409]);
    await release(saved.version);
    const next = await change('SAVE',saved.version,'DRAFT',alternate);
    const draft = await workspace(next.version);
    assert.equal(draft.activeVersion,saved.version);
    assert.deepEqual(draft.selected.items,alternate.items);
    await release(next.version);
    stage = 'open-pinned';
    const session = await request(learner,'POST',placement,{},[201]);
    checkPrivate(session);
    const sessionPath = placement + '/' + encodeURIComponent(session.sessionId);
    const [secondId,secondStatus] = databaseFacts(mysql,next.version);
    assert.equal(secondStatus,'PUBLISHED');
    assert.equal(session.contentPin.contentVersionId,secondId);
    await change('ROLLBACK',saved.version,'PUBLISHED');
    const restored = await workspace(saved.version);
    assert.deepEqual(restored.selected.items,edition.items);
    assert.equal(restored.activeVersion,saved.version);
    await change('ROLLBACK',next.version,'PUBLISHED');
    await change('WITHDRAW',next.version,'WITHDRAWN');
    // Restore the final trial edition immediately. Existing sessions keep their own sealed pin.
    await change('ROLLBACK',saved.version,'PUBLISHED');
    stage = 'historical-session';
    let current = await request(learner,'GET',sessionPath);
    assert.deepEqual(current.items,session.items);
    assert.deepEqual(current.contentPin,session.contentPin);
    for (let i = 0; i < 10; i++) {
      const {itemId,stem,options} = current.currentItem;
      const source = alternate.items.find(item => item.stem === stem);
      assert.deepEqual(options,source.options);
      const candidateResponse = {responseType:'CHOICE',selectedOptionIds:[source.correctOption]};
      const itemSequence = current.nextSequence;
      const responseDigest = createHash('sha256').update(JSON.stringify(
        [session.sessionId,itemId,itemSequence,candidateResponse])).digest('hex');
      const result = await request(learner,'POST',sessionPath + '/responses',
        {expectedStateVersion:current.stateVersion,itemId,itemSequence,candidateResponse,responseDigest,timeSpentSec:4});
      assert.equal(result.acceptedSequence,i+1);
      assert.ok(!Object.hasOwn(result,'outcome') && !Object.hasOwn(result,'explanation'));
      current = await request(learner,'GET',sessionPath);
    }
    assert.equal(current.status,'COMPLETED');
    const reportId = current.completedResult.reportId;
    assert.ok(reportId);
    const report = await request(learner,'GET','/assessment/placement/reports/' + encodeURIComponent(reportId) + '?include=review');
    assert.equal(report.review.items.length,10);
    for (const item of report.review.items) {
      const source = alternate.items.find(question => question.stem === item.stem);
      assert.equal(item.outcome,'FULL');
      assert.equal(item.answerOptionId,source.correctOption);
      assert.deepEqual(item.explanation,source.explanation);
    }
    stage = 'retest-and-readback';
    const fresh = await request(learner,'POST',sessionPath + '/retest',{},[201]);
    checkPrivate(fresh);
    const [contentId,state,count,active,head,actions,legacy] = databaseFacts(mysql,saved.version);
    assert.deepEqual([state,count,active,head,actions,legacy],['PUBLISHED',30,saved.version,revision,6,10]);
    assert.equal(fresh.contentPin.contentVersionId,contentId);
    assert.notEqual(secondId,contentId);
    assert.equal(databaseFacts(mysql,next.version)[1],'WITHDRAWN');
    assert.equal((await workspace()).activeVersion,saved.version);
    if(restoreTarget) {
      await change('ROLLBACK',restoreTarget,'PUBLISHED');
      const pinned=await workspace(restoreTarget);
      assert.equal(pinned.activeVersion,restoreTarget);
      assert.deepEqual(pinned.selected.items,targetedEdition().items);
    }
    return {result:'PASS',scope:'LOCAL_SYNTHETIC_ONLY',activeVersion:restoreTarget??active,revision,items:count,
      legacy,privateReadAndWriteDenied:true,replayAndConflicts:true,historicalReview:10,
      scriptSimulations:6,audioVerified:false};
  } catch (error) {
    const failure={result:'FAIL',stage,status:last?.calls.at(-1)?.status,
      code:last?.calls.at(-1)?.code,error:error.name,line:error.stack?.split('\n').find(l=>l.includes('local-placement-editions.mjs:'))};
    if(restoreTarget&&temporary.size) {
      failure.prior=restoreTarget;
      try {
        const head=await workspace(restoreTarget);
        failure.current=head.activeVersion;
        if(canRestoreTrial(head,restoreTarget,lastConfirmed,temporary)
          &&head.selected.version===restoreTarget&&head.selected.source===edition.source) {
          assert.deepEqual(head.selected.items,targetedEdition().items);
          await change('ROLLBACK',restoreTarget,'PUBLISHED');
          failure.current=(await workspace()).activeVersion;
        }
        failure.restored=failure.current===restoreTarget;
      }catch { failure.restored=false; }
    }
    console.error(JSON.stringify(failure));
    process.exitCode = 1;
  } finally {
    const results = await Promise.allSettled([editor.finish(), learner.finish()]);
    if (results.some(result => result.status === 'rejected')) throw new Error('Failed to verify sign-out');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await verify();
  if (result) console.log(JSON.stringify(result));
}
