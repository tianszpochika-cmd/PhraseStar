// L29-02. Use a fresh --prepare / --ready / --primary pair. No clock.
// --seed-main creates exactly one ordinary objective mistake on B, A has
// none. --verify checks independent skills links; --readback is read-only.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launch,login } from './local-skill-repair-browser.mjs';
import { readRun,asOwner,route } from './local-skill-repair-fixtures.mjs';
import { checkDocker,containers,docker,readJson,root } from './windows/local.mjs';
import { gatewayOrigin } from './local-iam.mjs';
import { practiceUnits } from '../content/local-practice-units.mjs';

const [id,mode,...other]=process.argv.slice(2);
assert(['--seed-main','--verify','--readback','--probe-tabs'].includes(mode) && !other.length);
const {dir,users,offset}=readRun(id);
assert(offset===0 && !existsSync(join(dir,'day-0.json')));
const baseline=join(dir,'main-book.json');
const readOnly=mode==='--readback' || mode==='--probe-tabs';
const api=gatewayOrigin+'/api/v1'+route;
const output=mkdtempSync(join(tmpdir(),'skill-link-'));
const counters={writes:0,warnings:0,blocked:0,errors:0,failed:[]};
const proof={mode,profiles:[],counters,output};
const variants=readJson(join(root,'services/content-service/src/main/resources/local-skills/repair-v1.json')).CET4;
let stage='setup',db,browser,current;

async function mainBook(user,index,seed=false) {
  return asOwner(user,async ({call})=>{
    const daily=await call('GET','/learning/today');
    if(seed && index===1 && daily.completedTodayCount===0) {
      const item=daily.items.find(t=>t.arrangement==='DUE' && t.practiceTaskId);
      assert(item && /^ltask_due_[1-9]\d+$/.test(item.practiceTaskId));
      const {question,completion,sessionId,assessed,stateVersion}=
        await call('POST','/learning/practice/today/'+item.practiceTaskId+'/open',{});
      const fixture=practiceUnits().flatMap(u=>u.content.gradableQuestions).find(q=>q.itemId===Number(item.itemId));
      assert(fixture && fixture.stem===question.stem);
      const ref=completion.completionFactRef;
      if(!assessed) {
        const option=question.options.find(v=>v.optionId!==fixture.answerRule.correctOption);
        const grade=await call('POST','/assessment/sessions/'+sessionId+'/attempts',{
          expectedStateVersion:stateVersion,submissionId:'sub_'+ref,
          items:[{itemId:question.itemId,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[option.optionId]}}],
        },[200,201],'answer-'+ref);
        assert.equal(grade.scoreBucket,'ZERO');
      }
      await call('POST','/learning/tasks/'+item.practiceTaskId+'/complete',completion,[200],'settle-'+ref);
    }
    const queue=await call('GET','/mastery/mistakes?includeRepairAvailability=true');
    assert.equal(queue.items.length,index);
    const current=await call('GET','/learning/today');
    assert.equal(current.completedTodayCount,index);
    const period=[];
    for(const kind of ['daily','weekly']) {
      const report=await call('GET','/learning/stats/'+kind+'-report');
      const {availability,newItems,reviewItems,accuracy}=report.period;
      period.push({availability,newItems,reviewItems,accuracy});
    }
    const query="SELECT COUNT(*),COUNT(DISTINCT session_id),COUNT(receipt_json),COALESCE(SUM(curriculum_outcome='ZERO'),0) "
      +"FROM learning_verified_practice WHERE tenant_id='platform' AND SHA2(principal_id,256)='"+user.owner+"'";
    const facts=docker('exec',db,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B learning_service -e "$1"','--',query);
    assert.deepEqual(facts.split('\t').map(Number),[index,index,index,index]);
    return {completed:index,ordinaryMistakes:queue.items.length,period,receipts:index};
  });
}

function cardState(snapshot,user) {
  const {revision,progress}=snapshot;
  assert.equal(progress.exams,1);
  assert.equal(progress.mistakes.length,1);
  const item=progress.mistakes[0];
  assert(item.paper==='CET4' && item.question===user.question);
  if(revision===6) assert(item.state==='PENDING_RETRY' && item.due && item.exercise && item.variantRef);
  else {
    assert.equal(revision,7);
    assert.equal(progress.repairs,1);
    assert.equal(progress.repairMatches,1);
    assert(item.state==='DELAY_VERIFY_D1' && !item.due && !item.variantRef && !item.exercise);
  }
  return item;
}
async function section(device,user,surface,caption) {
  const {app,page,visit,refresh}=device;
  const mistakes=surface==='mistakes';
  stage=app+' '+surface;
  const path=app==='web'?(mistakes?'/mistakes':'/b2/report')+'?localPractice=1'
    :'/#/pages/b10-report/b10-report?view='+surface+'&localPractice=1';
  let seen;
  if (app==='h5' && page.url().includes('/pages/b10-report/b10-report')) {
    const tab=page.locator('.report-tab:visible').nth(mistakes?0:1);
    const selected=await tab.evaluate(el=>el.classList.contains('active'));
    seen=await refresh(()=>selected?page.locator('[data-skill-progress-refresh]:visible').click():tab.click());
  } else {
    seen=await refresh(()=>page.url().endsWith(path)
      ? page.locator('[data-skill-progress-refresh]:visible').click() : visit(path));
  }
  cardState(seen,user);
  await device.check(seen,true,output,caption+'-'+surface);
  if(app==='h5') assert.equal(await page.locator('.report-tab:visible').evaluateAll(tabs=>
    tabs.findIndex(tab=>tab.classList.contains('active'))),mistakes?0:1);
  assert.equal(await page.locator('[data-skill-totals]:visible').count(),mistakes?0:1);
  assert.equal(await page.locator('[data-skill-summary]:visible').count(),mistakes?0:3);
  assert.equal(await page.locator('[data-open-skill-repair]:visible').count(),+(seen.revision===6));
  assert.equal(await page.locator('[data-skill-progress]:visible').count(),1);
  assert((await page.locator('[data-skill-progress]:visible').innerText()).includes('独立累计'));
  if (mistakes) {
    const row=app==='web'?'.v2-mistake-card:visible':'[data-mistake-item]:visible';
    assert.equal(await page.locator(row).count(),+(user.label==='b'));
    assert.equal(await page.locator('[data-empty-book]:visible').count(),+(user.label==='a'));
  }
  return seen;
}

async function checkLink(device,user,where) {
  const {app,page,refresh}=device;
  const button=page.locator('[data-open-skill-repair]:visible');
  stage=app+' follow '+where;
  const before=counters.writes;
  const data=await refresh(()=>button.click());
  const item=cardState(data,user);
  const suffix='localPractice=1&repair=CET4-'+user.question;
  assert(page.url().endsWith(suffix));
  await device.check(data,false,output,'practice-'+where);
  await page.waitForFunction(()=>{
    const node=document.querySelector('[data-skill-target=true]');
    if(!node) return false;
    const r=node.getBoundingClientRect();
    return r.top>=0 && r.bottom<=innerHeight+1;
  });
  assert.equal(counters.writes,before);
  return {data,item};
}

async function exercise(user,index,source) {
  current=user.label;
  const app=index?'h5':'web';
  const partner=index?'web':'h5';
  const devices=[];
  let changed=false;
  try {
    for(const platform of [app,partner]) {
      stage=platform+' login';
      const device=await login(browser,user,platform,counters);
      devices.push(device);
      const {page,visit}=device;
      let privateCalls=0;
      page.on('request',req=>{if(req.url().startsWith(api)) privateCalls++;});
      if (platform==='web') {
        await visit('/mistakes');
        await page.locator('[data-empty-book]:visible,.v2-mistake-card:visible').first().waitFor();
        assert.equal(await page.locator('[data-skill-progress]:visible').count(),0);
        assert.equal(privateCalls,0);
      }
      const first=await section(device,user,'daily','source');
      if (platform===partner && !readOnly && first.revision===6) {
        await checkLink(device,user,'report');
        stage=platform+' return to report';
        const prior=await device.refresh(()=>page.goBack());
        assert.equal(prior.revision,first.revision);
      }
      const book=await section(device,user,'mistakes','source');
      assert.equal(first.revision,book.revision);
    }
    const [primary,other]=devices;
    const {revision}=await section(primary,user,'mistakes','selected');
    if (revision===6 && !readOnly) {
      const {data,item}=await checkLink(primary,user,'book');
      const key=variants[user.question][0];
      assert.equal(key.stem,item.exercise.stem);
      stage=app+' submit';
      const {result}=await primary.submit(data,key.options.indexOf(key.reference));
      cardState(result,user);
      changed=true;
      stage=app+' return';
      const back=await primary.refresh(()=>primary.page.goBack());
      assert.equal(back.revision,7);
      await primary.check(back,true,output,'returned');
      assert.equal(await primary.page.locator('[data-open-skill-repair]:visible').count(),0);
    }
    for(const device of [other,primary]) {
      const status=await section(device,user,'daily','result');
      assert.equal(status.revision,7);
      const book=await section(device,user,'mistakes','result');
      assert.equal(book.revision,status.revision);
      assert.equal(book.progress.mistakes[0].nextAt,status.progress.mistakes[0].nextAt);
    }
    // Only a paper/position is public. It cannot cause another owner's data
    // or an unrelated variant to appear and cannot issue a command itself.
    const absent='CET4-'+users[1-index].question;
    const path=(app==='web'?'/listening?':'/#/pages/not-open/not-open?feature=listening&')+'localPractice=1&repair='+absent;
    stage=app+' absent target';
    const requested=await primary.refresh(()=>primary.visit(path));
    cardState(requested,user);
    await primary.page.locator('[data-skill-target=true]:visible').waitFor();
    assert.equal(await primary.page.locator('[data-repair]:visible,[data-repair-submit]:visible').count(),0);
  } catch (e) {
    proof.pages=[];
    for(const {page,app} of devices) {
      const details=await page.evaluate(()=>({
        report:!!document.querySelector('#private-report-page'),optIn:location.href.includes('localPractice=1'),
        state:document.querySelector('#private-report-page')?.getAttribute('data-report-state'),
        tabs:[...document.querySelectorAll('.report-tab')].map(el=>el.classList.contains('active')),
        progress:document.querySelectorAll('[data-skill-progress]').length,
        practice:document.querySelectorAll('[data-skills-toggle]').length,
        active:!!document.querySelector('[data-skill-target]'),
      })).catch(()=>({closed:true}));
      proof.pages.push({app,...details});
    }
    throw e;
  } finally {
    for(const device of devices) await device.close();
  }
  stage='independent report';
  assert.deepEqual(await mainBook(user,index),source);
  proof.profiles.push({profile:user.label,submitted:changed,via:app,ordinary:source,localState:'DELAY_VERIFY_D1'});
}
try {
  checkDocker();
  const mysql=containers(['mysql']).mysql;
  assert(mysql?.healthy);
  db=mysql.id;
  if(mode==='--seed-main') {
    assert(!existsSync(baseline));
    for (const [index,user] of users.entries()) proof.profiles.push(await mainBook(user,index,true));
    writeFileSync(baseline,JSON.stringify(proof.profiles,null,2),{flag:'wx',mode:0o600});
  } else if (mode==='--probe-tabs') {
    browser=await launch();
    const device=await login(browser,users[0],'h5',counters);
    const {page,visit,refresh}=device;
    try {
      proof.cold=[];
      for(const [index,view] of ['daily','weekly','mistakes'].entries()) {
        stage='hard reload '+view;
        const url='/#/pages/b10-report/b10-report?view='+view+'&localPractice=1';
        await visit(url);
        await page.locator('[data-repair]:visible').first().waitFor();
        await page.waitForLoadState('networkidle');
        const response=page.waitForResponse(r=>r.url()===api+'?include=progress' && r.request().method()==='GET',
          {timeout:7500}).catch(()=>undefined);
        await page.reload({waitUntil:'domcontentloaded'});
        const reply=await response;
        if(reply) {
          assert.equal(reply.status(),200);
          const data=(await reply.json()).data;
          cardState(data,users[0]);
          await device.check(data,true,output,'reload-'+view);
        }
        await page.locator('.report-tab.active:visible').waitFor();
        const active=await page.locator('.report-tab:visible').evaluateAll(tabs=>tabs.findIndex(t=>t.classList.contains('active')));
        proof.cold.push({view,active,expected:[1,2,0][index],show:!!reply,location:page.url().endsWith(url),
          state:await page.locator('#private-report-page').getAttribute('data-report-state')});
      }
      stage='default opted out';
      await visit('/#/pages/b10-report/b10-report?view=mistakes');
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('[data-empty-book]:visible').waitFor();
      assert.equal(await page.locator('[data-skill-progress]:visible').count(),0);
      proof.samePage=[];
      for(const [index,view] of ['daily','weekly','mistakes'].entries()) {
        stage='same hash '+view;
        const enabled=view!=='mistakes';
        const target='/#/pages/b10-report/b10-report?view='+view+(enabled?'&localPractice=1':'');
        await visit(target);
        await page.waitForLoadState('networkidle');
        await page.waitForFunction(({tab,enabled})=>{
          const active=[...document.querySelectorAll('.report-tab')].findIndex(t=>t.classList.contains('active'));
          return active===tab && Boolean(document.querySelector('[data-skill-progress]'))===enabled;
        },{tab:[1,2,0][index],enabled},{timeout:4000}).catch(()=>{});
        const active=await page.locator('.report-tab:visible').evaluateAll(tabs=>tabs.findIndex(t=>t.classList.contains('active')));
        const mounted=await page.locator('[data-skill-progress]:visible').count();
        proof.samePage.push({view,active,expected:[1,2,0][index],enabled,mounted,location:page.url().endsWith(target)});
      }
      stage='restore requested tab';
      assert(proof.cold.every(row=>row.expected===row.active && row.location && row.show));
      assert(proof.samePage.every(r=>r.active===r.expected && r.mounted===+r.enabled && r.location));
      assert.equal(counters.writes+counters.failed.length+counters.blocked+counters.errors+counters.warnings,0);
    } finally { await device.close(); }
  } else {
    const sources=readJson(baseline);
    browser=await launch();
    for(const [index,user] of users.entries()) {
      if(index) await wait(15000);
      await exercise(user,index,sources[index]);
    }
    stage='health';
    assert.equal(counters.writes,proof.profiles.filter(u=>u.submitted).length);
    assert.equal(counters.errors+counters.warnings+counters.blocked+counters.failed.length,0);
  }
  proof.result='PASS';
} catch(e) {
  proof.result='FAIL';
  proof.stage=stage;
  proof.profile=current;
  proof.error=e.name;
  proof.line=e.stack?.match(/local-skill-repair[-a-z]*[.]mjs:\d+/)?.[0];
  proof.status=e.message.match(/HTTP (\d{3})$/)?.[1];
  if(typeof e.actual==='number' && typeof e.expected==='number') {
    proof.actual=e.actual;
    proof.expected=e.expected;
  }
  process.exitCode=1;
} finally {
  await browser?.close();
  writeFileSync(join(dir,'links-'+Date.now()+'.json'),JSON.stringify(proof,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(proof));
}
