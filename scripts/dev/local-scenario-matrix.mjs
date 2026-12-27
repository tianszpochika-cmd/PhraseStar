// Reconstructed from R1 / BC / IC, not a replay of missing historical T01–T90.
import assert from 'node:assert/strict';
import { randomBytes,createHash } from 'node:crypto';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localClient } from './local-learner.mjs';
import { practiceUnits, workbookPracticeUnits } from '../content/local-practice-units.mjs';
import { workbooks } from '../content/practice-workbooks.mjs';
import { localCatalog } from '../content/catalog-readback.mjs';
import { checkDocker,containers,run,root } from './windows/local.mjs';

const minuteMode=process.argv[2]==='--minute-budget';
const expanded=minuteMode&&process.argv[3]==='--with-workbooks';
assert.equal(process.argv.length,expanded?4:minuteMode?3:2);
const extension=expanded?workbookPracticeUnits(workbooks()):[];
const totals={units:extension.length,skills:extension.reduce((n,u)=>n+u.content.items.length,0),
  questions:extension.reduce((n,u)=>n+u.content.gradableQuestions.length,0)};
if(expanded)assert.deepEqual(totals,{units:181,skills:819,questions:2457});
const taskCount=minuteMode?5:3;
checkDocker();
const mysql=containers(['mysql']).mysql;
assert.ok(mysql?.healthy);
const alias='qa-'+randomBytes(6).toString('hex');
const output=join(root,'.runtime','local-matrix');
mkdirSync(output,{recursive:true});
const rows=[];
const start=Date.now();
let group='BC-001…012';
let phase='initial';
const expect=(n,title,fact)=>{
  assert.equal(n,rows.length+1);
  rows.push({id:'LR-'+String(n).padStart(2,'0'),source:group,title,pass:!!fact});
};
const db=(schema,input)=>{
  assert.ok(['content_service','learning_service','assessment_service','iam_service'].includes(schema));
  return run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 '+schema],
    {input:'START TRANSACTION READ ONLY;\n'+input+'\nCOMMIT;\n'});
};
function script(name,...args){
  phase=name;
  const raw=run(process.execPath,['scripts/dev/'+name+'.mjs',...args],{timeout:450000});
  const result=JSON.parse(raw.split(/\r?\n/).at(-1));
  assert.equal(result.result,'PASS');
  return result;
}
const anon=localClient(),owner=localClient(),peer=localClient(),staff=localClient();
const get=(client,route,accepted)=>client.call('GET',route,undefined,accepted);
const status=client=>client.calls.at(-1)?.status;
const sealed=body=>!/(correctOption|answerRule|answerOptionId|readingRuleSeal|gradableQuestions|tokenDigest)/i.test(JSON.stringify(body));
const active=rows=>rows.filter(row=>row.arrangement==='DUE');
const sha=s=>createHash('sha256').update(s).digest('hex');
const number=n=>typeof n==='number'&&Number.isFinite(n);
try {
  phase='public';
  const catalog=await localCatalog(anon,'/public/content/catalog?pageSize=100');
  if(expanded)assert(catalog.pages>=3);
  const cards=catalog.items.filter(c=>c.contentCode.startsWith('lab.practice.'));
  const supplements=cards.filter(c=>c.contentCode.startsWith('lab.practice.workbook.'));
  const original=cards.filter(c=>!c.contentCode.startsWith('lab.practice.workbook.'));
  assert.deepEqual(supplements.map(c=>c.contentCode).sort(),extension.map(d=>d.contentCode).sort());
  const course=cards.find(c=>c.contentCode==='lab.practice.gate');
  const publicView=await get(anon,'/public/content/'+course.contentCode);
  const site=await get(anon,'/public/site/projection');
  assert(site.courses.length<=100);
  expect(1,'公开目录收齐本机课程',original.length===90&&cards.length===90+totals.units);
  expect(2,'公开版本唯一',new Set(cards.map(c=>c.contentVersionId)).size===cards.length);
  expect(3,'官网显示同一发布版本',site.courses.some(c=>c.contentVersionId===course.contentVersionId));
  expect(4,'目录只含已发布卡片',cards.every(c=>c.availability==='PUBLISHED'));
  expect(5,'公开详情不含判分材料',sealed(publicView)&&sealed(catalog));
  await get(anon,'/learning/today',[401]);
  expect(6,'访客不能读取今日任务',status(anon)===401);
  await get(anon,'/admin/content-commands',[401]);
  expect(7,'匿名后台读取被拒绝',status(anon)===401);
  phase='registration';
  await owner.start(alias,{verifyRegistrationReplay:true});
  expect(8,'同键注册得到同一身份与会话',owner.calls.filter(r=>r.route==='/auth/register'&&r.status===201).length===2);
  const unqualified=await get(owner,'/iam/principal/me');
  expect(9,'新账号尚无学习资格',unqualified.adultGate?.learningAccess!=='ELIGIBLE');
  await get(owner,'/learning/today',[403]);
  expect(10,'资格门不伪装为空任务',status(owner)===403);
  await owner.qualify();
  const me=await get(owner,'/iam/principal/me');
  expect(11,'成人资格由 IAM 确认',me.adultGate?.status==='PASSED'&&me.adultGate?.learningAccess==='ELIGIBLE');
  expect(12,'同一主体跨凭据轮换不变',me.principalId===unqualified.principalId);
  expect(13,'签署三份同意',me.consentState?.accepted===true&&(await get(owner,'/iam/consents')).items.filter(i=>i.decision==='ACCEPTED').length===3);
  expect(14,'普通学员没有后台内容写权限',!me.permissions.includes('content:write'));
  await get(owner,'/admin/content-commands/placement/editions',[403]);
  expect(15,'学员不可读定级后台',status(owner)===403);
  await owner.finish();
  expect(16,'退出后原刷新凭据失效',status(owner)===401);
  group='BC-013…022';
  const setup=script('local-first-day',alias,'15');
  await owner.start(alias);
  await peer.start('qa-matrix-peer');
  await peer.qualify();
  const target=await get(owner,'/learner/targets');
  const session=await get(owner,'/assessment/placement/sessions/latest');
  const completed=session.completedResult;
  const report=await get(owner,'/assessment/placement/reports/'+completed.reportId+'?include=review');
  const explanations=report.review.items??report.review;
  expect(17,'已保存目标与预算',target.status==='ACTIVE'&&target.dailyQuotaMinutes===15);
  expect(18,'按十题蓝图组卷',setup.answered===10&&session.manifest.totalItemCount===10);
  expect(19,'首答幂等回放',setup.firstReplay===true);
  expect(20,'逐题进度可在新登录恢复',session.status==='COMPLETED'&&session.acceptedSequence===10);
  expect(21,'题号不重复',new Set(session.items.map(q=>q.itemId)).size===10);
  expect(22,'开题快照不暴露答案',sealed(session.items));
  expect(23,'报告和会话锁同一快照',report.snapshotHash===session.contentPin.snapshotHash&&report.snapshotId===session.contentPin.snapshotId);
  expect(24,'逐题解释对应原选项',explanations.length===10&&explanations.every(q=>q.options.some(o=>o.optionId===q.answerOptionId)&&q.explanation));
  expect(25,'目标 pin 回到真实定级版本',String(target.pinnedContentVersionId)===String(session.contentPin.contentVersionId));
  group='BC-023…032';
  phase='plan';
  const today=await get(owner,'/learning/today');
  const plan=await get(owner,'/learning/plans/current');
  const initial=active(today.items);
  expect(26,'定级来源真实已评',plan.resultKind==='ASSESSED'&&report.resultKind==='ASSESSED');
  expect(27,'当前计划和今日任务一致',plan.planId===today.planId&&today.principalId===me.principalId);
  expect(28,'预算按目标读取',today.targetMinutes===target.dailyQuotaMinutes&&plan.targetMinutes===15);
  if(minuteMode) {
    assert.deepEqual(plan.dailyBudget,today.dailyBudget);
    assert.equal(today.dailyBudget.plannedMinutes,15);
    assert.deepEqual(initial.map(t=>t.estimatedMinutes).sort(),[2,2,3,3,5]);
  } else assert.equal(today.dailyBudget,undefined);
  expect(29,'首日任务数与分配一致',initial.length===setup.tasks&&initial.length===taskCount);
  expect(30,'同日任务没有重复',new Set(initial.map(x=>x.itemId)).size===taskCount);
  expect(31,'排程使用已登记 SRS 版本',today.algorithmVersion==='SM2_Q03_V1');
  expect(32,'不再以旧定级题充当新学',initial.every(t=>t.practiceRef.contentCode.startsWith('lab.practice.')));
  expect(33,'学习内容能追溯到公开版本',initial.every(t=>cards.some(c=>c.contentCode===t.practiceRef.contentCode&&String(c.contentVersionId)===String(t.practiceRef.contentVersionId))));
  expect(34,'刷新保持可行动集合',JSON.stringify(initial.map(t=>t.itemId))===JSON.stringify(active((await get(owner,'/learning/today')).items).map(t=>t.itemId)));
  group='BC-033…062';
  phase='practice';
  const open=()=>owner.call('POST','/learning/practice/today/'+initial[0].practiceTaskId+'/open',{});
  const question=await open();
  expect(35,'会话题目对应排程指针',String(question.question.itemId)===initial[0].itemId);
  expect(36,'首次进入未判分',question.assessed===false&&sealed(question));
  expect(37,'选项可作答且互异',question.question.options.length>=2&&new Set(question.question.options.map(o=>o.optionId)).size===question.question.options.length);
  expect(38,'开练后断点回到同一会话',(await open()).sessionId===question.sessionId);
  await get(peer,'/assessment/sessions/'+question.sessionId,[403,404]);
  expect(39,'另一学员不可读取会话',[403,404].includes(status(peer)));
  await owner.finish();
  const done=script('local-today',alias,'--share');
  await owner.start(alias);
  const final=await get(owner,'/learning/today');
  if (minuteMode) assert.equal(final.dailyBudget.usedMinutes,15);
  expect(40,'完成开练中的任务和其余新题',done.attempted===taskCount&&done.completed===taskCount);
  expect(41,'重放不增加结算次数',final.completedTodayCount===taskCount);
  expect(42,'预算用尽不再额外发题',active(final.items).length===0&&final.emptyReason==='COMPLETED');
  const digest=sha(me.principalId);
  const where="tenant_id='platform' AND SHA2(principal_id,256)='"+digest+"'";
  const result=db('learning_service',`SELECT COUNT(*),COUNT(DISTINCT session_id),COUNT(DISTINCT attempt_id),
    SUM(curriculum_outcome='FULL'),SUM(curriculum_dimension='VOCABULARY'),COUNT(DISTINCT curriculum_dimension)
    FROM learning_verified_practice WHERE ${where} AND practice_kind='TODAY' AND settled_at IS NOT NULL;`).split('\t').map(Number);
  const [n,sessions,attempts,correct,vocab,skills]=result;
  expect(43,'结算行等于服务器任务数',n===taskCount);
  expect(44,'每个结算对应独立测评会话',sessions===n);
  expect(45,'每个结算只消费一次作答',attempts===n);
  expect(46,'新学包含多个技能',skills>1);
  const review=db('learning_service',`SELECT COUNT(*),SUM(verified_algorithm_version='SM2_Q03_V1'),
    SUM(verified_transition_json IS NOT NULL) FROM b25_learning_review WHERE ${where};`).split('\t').map(Number);
  expect(47,'只有词汇进入词汇复习',vocab>0&&review[0]===vocab);
  expect(48,'每条复习保存算法版本',review[1]===vocab);
  expect(49,'复习前后状态可追溯',review[2]===vocab);
  const mistakes=await get(owner,'/assessment/mistakes');
  expect(50,'仅答错项入本',mistakes.count===n-correct&&mistakes.items.every(i=>i.scoreBucket==='ZERO'));
  group='BC-063…070';
  phase='reports';
  const daily=(await get(owner,'/learning/stats/daily-report')).period;
  const weekly=(await get(owner,'/learning/stats/weekly-report')).period;
  expect(51,'日报与作答总数相同',daily.availability==='READY'&&daily.newItems+daily.reviewItems===n);
  expect(52,'周报包含首日学习',weekly.availability==='READY'&&weekly.newItems+weekly.reviewItems===n);
  expect(53,'正确率按答题数重算',daily.accuracy===Math.round(100*correct/n)&&weekly.accuracy===daily.accuracy);
  expect(54,'按北京时间划分学习日',daily.learningDayZone==='Asia/Shanghai');
  expect(55,'没有计时就不估算时长',daily.activeMillis===null&&daily.durationStatus==='NOT_RECORDED');
  expect(56,'分享预览绑定摘要',/^[a-f0-9]{64}$/.test(daily.previewDigest));
  expect(57,'旧预览拒绝分享',done.staleShareRejected===true);
  expect(58,'匿名分享可撤回',done.sharedAndRevoked===true);
  group='BC-071…084';
  phase='publishing';
  const material=practiceUnits();
  const learnerCatalog=await localCatalog(owner,'/content/learner/catalog?pageSize=100');
  const learnerTrials=learnerCatalog.items.filter(c=>c.contentCode.startsWith('lab.practice.'));
  assert.deepEqual(learnerTrials,cards);
  assert(sealed(learnerCatalog));
  const set=new Set([...material,...extension].map(c=>c.contentCode));
  expect(59,'发布目录和试学源单元一一对应',cards.every(c=>set.has(c.contentCode))&&set.size===cards.length);
  const lesson=await get(owner,'/content/learner/'+course.contentCode);
  expect(60,'详情与列表同版',lesson.content.contentVersionId===course.contentVersionId);
  expect(61,'详情顶层版本水位一致',lesson.contentEpoch===lesson.content.contentEpoch);
  expect(62,'学员可学习有效内容',lesson.learnerAccess.available===true);
  expect(63,'学员卡片无判分材料',sealed(lesson));
  const counts=filter=>db('content_service',`SELECT COUNT(*),COALESCE(SUM(v.copyright_status='ACTIVE'),0),COALESCE(SUM(v.rights_allows_learning),0),
    SUM(v.editor<>v.first_reviewer AND v.editor<>v.final_reviewer AND v.editor<>v.publisher AND v.first_reviewer<>v.final_reviewer
    AND v.first_reviewer<>v.publisher AND v.final_reviewer<>v.publisher),SUM(JSON_LENGTH(v.payload_json,'$.items')),
    SUM(JSON_LENGTH(v.payload_json,'$.gradableQuestions')) FROM content_definition c JOIN content_version v
    ON c.content_id=v.content_id AND c.current_published_version_id=v.content_version_id
    WHERE c.tenant_id='platform' AND v.status='PUBLISHED' AND v.rights_source_code='LOCAL-SYNTHETIC-COURSE-V1'
      AND c.content_code ${filter} LIKE 'lab.practice.workbook.%';`).split('\t').map(Number);
  const marks=counts('NOT');
  const extra=counts('');
  assert.equal(extra[0],totals.units);
  if(expanded)assert.deepEqual(extra,[181,181,181,181,819,2457]);
  expect(64,'发布指针属于当前有效版本',marks[0]===90);
  expect(65,'每份试学版本权利有效',marks[1]===90);
  expect(66,'学习渠道显式授权',marks[2]===90);
  expect(67,'受控双审四身份不重合',marks[3]===90);
  expect(68,'主练习技能组可核对',marks[4]===630);
  expect(69,'主变式合计数量一致',marks[5]===1890);
  expect(70,'讲解同版覆盖',Number(db('content_service',`SELECT COUNT(*) FROM content_curriculum_explanation x
    JOIN content_definition d ON x.content_version_id=d.current_published_version_id WHERE d.content_code LIKE 'lab.practice.%'
    AND d.content_code NOT LIKE 'lab.practice.workbook.%';`))===1890);
  assert.equal(Number(db('content_service',`SELECT COUNT(*) FROM content_curriculum_explanation x
    JOIN content_definition d ON x.content_version_id=d.current_published_version_id WHERE d.content_code LIKE 'lab.practice.workbook.%';`)),totals.questions);
  const events=db('content_service',`SELECT COUNT(*),COUNT(DISTINCT dedupe_key),SUM(status='PUBLISHED')
    FROM content_outbox_event WHERE aggregate_id LIKE 'lab.practice.%' AND aggregate_id NOT LIKE 'lab.practice.workbook.%'
      AND event_name='content.public_projection.invalidated.v1';`).split('\t').map(Number);
  const extraEvents=db('content_service',`SELECT COUNT(*),COUNT(DISTINCT dedupe_key),COALESCE(SUM(status='PUBLISHED'),0)
    FROM content_outbox_event WHERE aggregate_id LIKE 'lab.practice.workbook.%'
      AND event_name='content.public_projection.invalidated.v1';`).split('\t').map(Number);
  assert.deepEqual(extraEvents,[totals.units,totals.units,totals.units]);
  expect(71,'发布投影发件箱有独立去重键',events[0]===90&&events[1]===90);
  expect(72,'投影失效事件均已发布',events[2]===90);
  const check=JSON.parse(run(process.execPath,['scripts/content/check-local-drafts.mjs']));
  expect(73,'原教研草稿仍完好',check.result==='PASS'&&check.checked===2250&&check.disagreements===0);
  group='BC-085…102/185…198';
  await Promise.all([owner.finish(),peer.finish()]);
  const support=script('local-support-journey');
  expect(74,'客服回复与关闭可回读',support.state==='CLOSED'&&support.messages===3);
  expect(75,'其他学员看不到工单',support.otherLearner===404);
  expect(76,'无客服权限不能读后台会话',support.adminDenied===403);
  await staff.start('editor');
  const workspace=await get(staff,'/admin/content-commands/placement/editions');
  expect(77,'后台题集版本持久化',workspace.revision>=12&&workspace.editions.length>=2);
  expect(78,'当前题集唯一',workspace.editions.filter(e=>e.status==='PUBLISHED').length===1);
  expect(79,'已撤回版本保留历史',workspace.editions.some(e=>e.status==='WITHDRAWN'));
  expect(80,'编辑端不放开未审题集',workspace.editions.find(e=>e.version===workspace.activeVersion)?.status==='PUBLISHED');
  expect(81,'已发布定级题集覆盖三档',workspace.editions.find(e=>e.version===workspace.activeVersion)?.itemCount===30);
  await staff.finish();
  const privacy=script('local-privacy');
  expect(82,'账号导出生成下载',privacy.status==='DOWNLOAD_ISSUED');
  expect(83,'下载链接不可再次使用',privacy.linkReplay===410);
  const cooling=script('local-cooling-off');
  expect(84,'注销冷静期可撤回且旧会话撤销',cooling.oldSessionRevoked&&cooling.restricted&&cooling.cancelled);
  group='R1-001/004/048/058/068, IC-109…111';
  const matrix=script('local-browser-check','--login','--admin');
  const evidence=JSON.parse(readFileSync(join(matrix.output,'checks.json'),'utf8')).observations;
  const pages=evidence.filter(row=>row.widths);
  for(const [i,app] of ['web','mobile','admin','site'].entries()) {
    const samples=pages.filter(row=>row.name.startsWith(app+'-'));
    expect(85+i,app+' 两种界面语言、三主题及四种宽度',samples.length===6&&samples.every(r=>
      r.ok&&r.widths.length===4&&r.widths.every(w=>w.excess===0)&&!r.errors&&!r.failedAssets));
  }
  expect(89,'官网实际读取非空目录',evidence.some(r=>r.name==='site-catalogue'&&r.live==='published'&&r.ok));
  expect(90,'三端真实登录退出与限流恢复',evidence.filter(r=>r.name.endsWith('-session')&&r.auth===200&&r.logout===200).length===3&&
    evidence.filter(r=>r.name.endsWith('-limit')&&r.retryEnabled).length===3);
  phase='complete';
  assert.equal(rows.length,90);
} catch(error) {
  console.error(JSON.stringify({phase,name:error.name,last:rows.at(-1)?.id,line:error.stack?.split('\n').find(l=>l.includes('local-scenario-matrix.mjs:'))}));
  process.exitCode=1;
} finally {
  const cleanup=await Promise.allSettled([owner,peer,staff].map(c=>c.finish()));
  const failed=rows.filter(row=>!row.pass).map(row=>row.id);
  const ok=rows.length===90&&!failed.length&&cleanup.every(r=>r.status==='fulfilled')&&!process.exitCode;
  const result={result:ok?'PASS':'FAIL',scope:'RECONSTRUCTED_R1',minuteMode,workbookExpected:totals,elapsedMs:Date.now()-start,tested:rows.length,failed};
  writeFileSync(join(output,alias+'.json'),JSON.stringify({...result,rows},null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(result));
  if(!ok)process.exitCode=1;
}
