// L38-01. Authenticated pages only. Never send another session’s timer data.
// The optional second immediate correction is initiated by the learner's UI.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { localBrowserContext,loginUrl } from './local-browser-policy.mjs';
import { gatewayOrigin,learnerOrigin } from './local-iam.mjs';
import { launch } from './local-skill-repair-browser.mjs';
import { credentials } from './local-curriculum-fixtures.mjs';
import { root, readJson } from './windows/local.mjs';

const api=gatewayOrigin+'/api/v1';
const mobileOrigin='http://127.0.0.1:'+readJson(join(root,'config/local-ports.json')).services['mobile-h5-dev'].port;
const successful=async response=>{
  assert(response.ok());
  const envelope=await response.json();
  return envelope.data??envelope;
};

async function device(browser,user,app,item,target,expected,answer,folder) {
  const mobile=app==='h5';
  const origin=mobile?mobileOrigin:learnerOrigin;
  const repair=api+'/learning/practice/repair/'+target;
  const feed=api+(mobile?'/mastery/mistakes':'/learning/mistakes/queue');
  let errors=0,blocked=0,posts=0,session='';
  const failures=[];
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1320,height:880},
    reducedMotion:'reduce',hasTouch:mobile},()=>blocked++);
  if(answer) await context.route('**/*',route=>{
    const req=route.request();
    if(req.method()==='POST' && req.headers()['idempotency-key']
      && (req.url()===repair+'/open' || req.url()===repair+'/complete' ||
        session && req.url()===api+'/assessment/sessions/'+session+'/attempts')
      && !/identifier|password|accessToken|principalId|tenantId|scoreBucket/i.test(req.postData()??'')) {
      posts++;
      return route.continue();
    }
    return route.fallback();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror',()=>errors++);
  page.on('console',msg=>{if(msg.type()==='error'||msg.type()==='warning') errors++;});
  page.on('response',r=>{if(r.status()>=400) failures.push(r.status());});
  try {
    await page.goto(origin+(mobile?'/#/pages/login/login':'/login'));
    const input=page.locator('input[name=identifier]:visible').first();
    await input.waitFor();
    assert.equal(new URL(page.url()).origin,origin);
    const auth=credentials(user.name);
    await input.fill(auth.identifier);
    await page.locator('input[name=password]:visible').first().fill(auth.password);
    const [login]=await Promise.all([
      page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
      page.locator(mobile?'.login-submit':'button[type=submit]').first().click(),
    ]);
    assert(login.ok());
    await page.waitForFunction(()=>!location.href.includes('/login'));
    await page.waitForLoadState('networkidle');
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url().split('?')[0]===feed && r.request().method()==='GET'),
      page.goto(origin+(mobile?'/#/pages/b10-report/b10-report?view=mistakes':'/mistakes')),
    ]);
    const {items}=await successful(response);
    assert.equal(items.length,1);
    const source=items[0];
    assert.equal(String(source.itemId),item);
    assert.equal(source.mistakeStatus,expected);
    assert.equal(source.repairProgress.workflowState,expected);
    assert.equal(String(mobile?source.mistakeId:source.repairTargetId),target);
    const card=page.locator('[data-mistake-item="'+item+'"]:visible').first();
    await card.waitFor();
    const button=card.locator('[data-start-verified-repair]:visible');
    if(expected==='REOPENED') {
      await button.waitFor();
      assert.equal(await button.count(),1);
      assert(await button.isEnabled());
      assert.equal(source.repairProgress.isDue,true);
    } else {
      assert.equal(await button.count(),0);
      assert.equal(source.repairProgress.isDue,false);
    }
    assert.equal(await page.locator('[data-mistake-item]:visible').count(),1);
    assert((await card.locator('[data-closure]').innerText()).trim().length>0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await card.screenshot({path:join(folder,app+'-'+expected+'.png'),animations:'disabled'});
    if(answer) {
      assert(expected==='REOPENED');
      const [open]=await Promise.all([
        page.waitForResponse(r=>r.url()===repair+'/open' && r.request().method()==='POST'),
        button.click(),
      ]);
      const assignment=await successful(open);
      session=assignment.sessionId;
      assert(/^asess_[a-zA-Z0-9_.:-]+$/.test(session) && assignment.repairProgress.verificationStage==='IMMEDIATE_REPAIR');
      assert.notEqual(String(assignment.question.itemId),item);
      const panel=page.locator('[data-practice-kind=repair]:visible').first();
      await panel.waitFor();
      if(!assignment.assessed) {
        const option=answer(assignment.question);
        assert(/^[a-z]$/.test(option));
        await panel.locator('[data-answer-option="'+option+'"]:visible').click();
      }
      const [complete,graded]=await Promise.all([
        page.waitForResponse(r=>r.url()===repair+'/complete' && r.request().method()==='POST'),
        assignment.assessed?null:page.waitForResponse(r=>r.url()===api+'/assessment/sessions/'+session+'/attempts' && r.request().method()==='POST'),
        panel.locator('[data-submit-practice]:visible').click(),
      ]);
      if(graded) assert.equal((await successful(graded)).scoreBucket,'FULL');
      const receipt=await successful(complete);
      assert(receipt.status==='PASSED' && receipt.repairProgress.workflowState==='DELAY_VERIFY_D1');
      assert.equal(posts,assignment.assessed?2:3);
    }
    assert.equal(errors+blocked+failures.length,0);
    return {app,expected,posts,errors,blocked};
  } catch(error) {
    error.detail={app,expected,posts,errors,blocked,failures};
    throw error;
  } finally { await context.close(); }
}

export async function observe(user,index,item,target,state,answer,folder) {
  const browser=await launch();
  const evidence=[];
  try {
    // The companion reads first. A uses Web, B uses H5 for the correction.
    for (const [i,app] of (index?['web','h5']:['h5','web']).entries()) {
      evidence.push(await device(browser,user,app,item,target,state,i===1?answer:null,folder));
    }
    return evidence;
  } finally { await browser.close(); }
}
