// L10-04 / R1-043, R1-051. Synthetic practice only. No review, rights or publication decisions.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { buildCurriculum } from './local-curriculum.mjs';
import { localLicense, localSource, practiceUnits, workbookPracticeUnits } from './local-practice-units.mjs';
import { gatewayOrigin, iamOrigin } from '../dev/local-iam.mjs';
import { localClient } from '../dev/local-learner.mjs';
import { checkDocker, containers, run } from '../dev/windows/local.mjs';

export function courseExplanations() {
  const lessons = new Map(buildCurriculum().lessons.map(unit => [unit.id.replace(/^local\.en\./, 'lab.practice.'),unit]));
  return practiceUnits().map(({contentCode,content}) => {
    const lesson = lessons.get(contentCode);
    const passage = new Map(lesson.article.blocks.map(block => [block.blockId,block.text]));
    const original = [
      ...lesson.words.flatMap(word => word.questions.map(question => [question,passage.get(word.blockId)])),
      ...lesson.grammar.questions.map(question => [question,question.model]),
      ...lesson.article.reading.map(question => [question,passage.get(question.evidenceBlockId)]),
    ];
    assert.equal(original.length,content.gradableQuestions.length);
    const items = content.gradableQuestions.map(({itemId,stem,options,answerRule,evidenceBlockId},index) => {
      const [source,example] = original[index];
      assert.ok(stem === source.stem || stem.endsWith('\n\n' + source.stem));
      assert.deepEqual(options,source.options);
      assert.equal(answerRule.correctOption,source.answerRule.correctOption);
      assert.equal(evidenceBlockId,source.evidenceBlockId);
      const correct = options.find(option => option.optionId === answerRule.correctOption);
      assert.ok(correct);
      if (source.model) {
        assert.ok(stem.includes('___'));
        assert.equal(example,stem.replace('___',() => correct.label));
      } else assert.ok(example && [...passage.values()].includes(example));
      const explanation = {'zh-CN':source.explanation,'en-US':example};
      assert.ok(Object.values(explanation).every(text => typeof text === 'string' && text.trim() && text.length <= 1000));
      return {itemId,stem,options,answerOptionId:answerRule.correctOption,explanation};
    });
    return {contentCode,items};
  });
}

export function completeWorkbookStem(stem,label) {
  const count=stem.split('___').length-1;
  if(!count)return stem+' — '+label;
  if(count===1)return stem.replace('___',()=>label);
  const parts=label.split(/,\s*/);
  if(parts.length===1 && count===2 && /both gaps/i.test(stem))return stem.replaceAll('___',()=>label);
  assert.ok(parts.length===count&&parts.every(v=>v.trim()),'Unresolved workbook gaps');
  let i=0;
  return stem.replaceAll('___',()=>parts[i++]);
}

export function workbookExplanations(pack) {
  return workbookPracticeUnits(pack).map(({contentCode,content},index)=>{
    const unit=pack.units[index];
    const blocks=new Map(unit.article.blocks.map(block=>[block.blockId,block.text]));
    const original=[...unit.grammar.questions,...unit.article.reading];
    const items=content.gradableQuestions.map(({itemId,stem,options,answerRule,evidenceBlockId},i)=>{
      const source=original[i];
      assert.equal(answerRule.correctOption,source.answerRule.correctOption);
      assert.equal(source.evidenceBlockId,evidenceBlockId);
      assert.deepEqual(options,source.options);
      const answerOptionId=answerRule.correctOption;
      const correct=options.find(option=>option.optionId===answerOptionId).label;
      const english=evidenceBlockId?blocks.get(evidenceBlockId):completeWorkbookStem(stem,correct);
      const explanation={'zh-CN':source.explanation,'en-US':english};
      assert.ok(Object.values(explanation).every(t=>typeof t==='string' && t.trim() && t.length<=1000));
      return {itemId,stem,options,answerOptionId,explanation};
    });
    return {contentCode,items};
  });
}

function published(candidates, limit) {
  assert.equal(gatewayOrigin,'http://127.0.0.1:18070');
  assert.equal(iamOrigin,'https://127.0.0.1:18087');
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  assert.ok(mysql?.healthy);
  const sql = input => run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 content_service'],{input});
  // Read only IDs and active owner facts. Only content-service writes the overlay.
  const rows = sql("SELECT c.content_code,v.content_version_id FROM content_definition c " +
    "JOIN content_version v ON v.content_id=c.content_id AND c.current_published_version_id=v.content_version_id " +
    "WHERE c.tenant_id='platform' AND c.content_code LIKE 'lab.practice.%' AND v.status='PUBLISHED' " +
    "AND v.rights_source_code='" + localSource + "' AND v.rights_license_code='" + localLicense + "';");
  assert.ok(rows,'No published local practice units');
  const versions = new Map(rows.split(/\r?\n/).map(row => {
    const [code,value] = row.split('\t');
    assert.match(code,/^lab\.practice\.[a-z0-9._-]{1,100}$/);
    assert.ok(Number.isSafeInteger(+value) && +value > 0);
    return [code,+value];
  }));
  const units = candidates.filter(unit => versions.has(unit.contentCode)).slice(0,limit)
    .map(unit => ({...unit,contentVersionId:versions.get(unit.contentCode)}));
  assert.ok(units.length > 0,'No matching synthetic course versions');
  return {units,sql};
}

export async function attach(candidates, limit) {
  const {units,sql} = published(candidates,limit);
  const editor = localClient();
  let inserted = 0;
  let items = 0;
  try {
    await editor.start('editor');
    await editor.qualify();
    const path = '/admin/content-commands/curriculum/explanations';
    for (let offset = 0; offset < units.length; offset += 5) {
      const batch = units.slice(offset,offset + 5);
      const key = randomUUID();
      async function post() {
        for (let attempt = 0; ; attempt++) {
          try {
            return await editor.call('POST',path,{units:batch},[200],key);
          } catch (error) {
            const status = editor.calls.at(-1)?.status;
            if (attempt >= 2 || ![429,401].includes(status)) throw error;
            if (status === 429) await wait(61000);
            else await editor.call('POST','/auth/token/refresh');
          }
        }
      }
      const receipt = await post();
      if (offset === 0) assert.deepEqual(await post(),receipt);
      assert.equal(receipt.units,batch.length);
      assert.equal(receipt.items,batch.reduce((sum,unit) => sum + unit.items.length,0));
      assert.ok(Number.isInteger(receipt.inserted) && receipt.inserted >= 0 && receipt.inserted <= receipt.items);
      items += receipt.items;
      inserted += receipt.inserted;
    }
    const ids = units.map(unit => unit.contentVersionId).join(',');
    const stored = sql("SELECT COUNT(*) FROM content_curriculum_explanation WHERE tenant_id='platform' " +
      "AND content_version_id IN (" + ids + ") AND CHAR_LENGTH(explanation_zh)>0 AND CHAR_LENGTH(explanation_en)>0;");
    assert.equal(+stored,items);
    return {mode:'LOCAL_SYNTHETIC_ONLY',units:units.length,items,inserted,unchanged:items-inserted};
  } catch (error) {
    console.error(JSON.stringify({operation:'attach-course-explanations',items,inserted,status:editor.calls.at(-1)?.status,
      code:editor.calls.at(-1)?.code}));
    throw error;
  } finally {
    await editor.finish();
  }
}

async function verify(candidates,questionId) {
  const {units:[unit]} = published(candidates,1);
  const {contentCode,contentVersionId} = unit;
  const learner = localClient();
  const other = localClient();
  const reviewed = [];
  try {
    await learner.start('course-feedback');
    await learner.qualify();
    await other.start('course-feedback-other');
    await other.qualify();
    const workbook=contentCode.startsWith('lab.practice.workbook.');
    const cases=questionId?[[unit.items.findIndex(item=>item.itemId===questionId),'GRAMMAR']]:workbook?[
      [unit.items.slice(0,9).findIndex(i=>i.stem.includes('___')),'GRAMMAR'],
      [unit.items.slice(0,9).findIndex(i=>!i.stem.includes('___')),'GRAMMAR'],[9,'READING']
    ]:[[0,'VOCABULARY'],[15,'GRAMMAR'],[18,'READING']];
    for (const [index,type] of cases) {
      assert.ok(index>=0,'Pick a workbook with cloze and direct questions');
      const item = unit.items[index];
      const key = randomUUID();
      const session = await learner.call('POST','/assessment/sessions',{
        contentCode,contentVersionId,mode:'PRACTICE',itemIds:[String(item.itemId)],clientSessionRef:key,
      },[200,201],key);
      assert.equal(session.items.length,1);
      assert.equal(session.items[0].itemId,item.itemId);
      assert.equal(session.items[0].itemType,type);
      assert.doesNotMatch(JSON.stringify(session.items),/"(explanation|answerOptionId|answerRule|correctOption|ruleDigest)"/);
      const selected = index === cases[1]?.[0] ? item.options.find(o => o.optionId !== item.answerOptionId).optionId : item.answerOptionId;
      const path = '/assessment/sessions/' + encodeURIComponent(session.sessionId);
      const attempt = await learner.call('POST',path + '/attempts',{
        expectedStateVersion:session.stateVersion,submissionId:'sub_' + randomUUID(),
        items:[{itemId:item.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[selected]}}],
      },[200,201]);
      const expected = selected === item.answerOptionId ? 'FULL' : 'ZERO';
      assert.equal(attempt.scoreBucket,expected);
      const completed = await learner.call('GET',path);
      assert.ok(completed.reportId && completed.status === 'ASSESSED');
      const reportPath = '/assessment/reports/' + encodeURIComponent(completed.reportId);
      const plain = await learner.call('GET',reportPath);
      assert.ok(!Object.hasOwn(plain,'review'));
      const withReview = reportPath + '?include=review';
      const report = await learner.call('GET',withReview);
      assert.equal(report.review.status,'READY');
      assert.equal(report.review.items.length,1);
      const [feedback] = report.review.items;
      assert.equal(feedback.itemId,item.itemId);
      assert.equal(feedback.outcome,expected);
      assert.equal(feedback.selectedOptionId,selected);
      assert.equal(feedback.answerOptionId,item.answerOptionId);
      assert.deepEqual(feedback.explanation,item.explanation);
      await other.call('GET',withReview,undefined,[404]);
      reviewed.push(type);
    }
    return {mode:'LOCAL_SYNTHETIC_REVIEW',contentCode,reviewed,otherAccountDenied:true};
  } catch (error) {
    console.error(JSON.stringify({operation:'verify-course-explanations',reviewed,status:learner.calls.at(-1)?.status,
      code:learner.calls.at(-1)?.code}));
    throw error;
  } finally {
    const results = await Promise.allSettled([learner.finish(),other.finish()]);
    if (results.some(result => result.status === 'rejected')) throw new Error('Could not verify sign-out');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode,limit = '90',...extra] = process.argv.slice(2);
    if(mode==='--verify-gaps'&&process.argv.length===3){
      const {workbooks}=await import('./practice-workbooks.mjs');
      const pack=workbooks();
      const exercises=workbookExplanations(pack);
      const verified=[];
      for(const id of [66012109,66023508,66042208,66020306]){
        const candidates=exercises.filter(u=>u.items.some(i=>i.itemId===id));
        assert.equal(candidates.length,1);
        const result=await verify(candidates,id);
        assert(result.otherAccountDenied&&result.reviewed.length===1);
        verified.push(id);
      }
      console.log(JSON.stringify({result:'PASS',scope:'WORKBOOK_FEEDBACK',verified}));
    } else {
    const workbook=mode==='--verify-workbook'&&/^[abc][12]-[0-9]{2}$/.test(limit)&&!extra.length;
    assert.ok(workbook || mode === undefined || (mode === '--verify' && process.argv.length === 3)
      || (mode === '--import' && !extra.length && /^[1-9]\d?$/.test(limit) && +limit <= 90),
      'Use no arguments to validate only, --import [1..90] to attach, --verify, --verify-workbook <pack> or --verify-gaps locally');
    const source = workbook ? workbookExplanations((await import('./reviewed-intake.mjs')).checkedWorkbooks([limit]))
      .filter(u=>u.items.slice(0,9).some(i=>i.stem.includes('___'))&&u.items.slice(0,9).some(i=>!i.stem.includes('___')))
      : courseExplanations();
    const result = workbook || mode === '--verify' ? await verify(source) : mode === '--import' ? await attach(source,+limit)
      : {mode:'OFFLINE_VALIDATION',units:source.length,items:source.reduce((sum,unit) => sum + unit.items.length,0)};
    console.log(JSON.stringify({result:'PASS',...result}));
    }
  } catch (error) {
    console.error(JSON.stringify({result:'FAIL',reason:error.name,line:error.stack?.split('\n')
      .find(line => line.includes('local-course-explanations.mjs:'))}));
    process.exitCode = 1;
  }
}
