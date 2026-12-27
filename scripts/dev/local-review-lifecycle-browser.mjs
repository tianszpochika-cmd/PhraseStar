// L31-01. Existing explicitly consenting test owners only. Page loads may
// refresh this owner's private experiment but cannot change consent or read marks.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { localBrowserContext,loginUrl } from './local-browser-policy.mjs';
import { credentials } from './local-curriculum-fixtures.mjs';
import { launch } from './local-skill-repair-browser.mjs';
import { gatewayOrigin,learnerOrigin } from './local-iam.mjs';
import { root,readJson } from './windows/local.mjs';

export async function observeReminder(account,index,offset,visible,folder) {
  const granting=offset===0;
  const mobile=!granting && (index===1)===visible;
  const port=readJson(join(root,'config/local-ports.json')).services['mobile-h5-dev'].port;
  const origin=mobile?'http://127.0.0.1:'+port:learnerOrigin;
  const app=mobile?'h5':'web';
  const api=gatewayOrigin+'/api/v1';
  const refresh=api+'/notifications/local-review/refresh';
  const optional=mobile?[api+'/iam/account-deletions/current',api+'/privacy/exports/current']:[];
  const empty=new Set(),messages=[];
  const failures=[];
  let errors=0,blocked=0,requests=0,refreshed=false;
  const browser=await launch();
  try {
    const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1320,height:864},
      reducedMotion:'reduce',hasTouch:mobile},()=>blocked++);
    if(granting) await context.route(api+'/notifications/local-review/consent',route=>{
      const request=route.request();
      if(request.method()==='PUT' && request.headers()['if-match']==='0' && request.headers()['idempotency-key']) {
        const body=request.postDataJSON();
        if(Object.keys(body).length===2 && body.expectedVersion===0 && body.granted===true) return route.continue();
      }
      return route.fallback();
    });
    await context.route(refresh,route=>{
      const request=route.request();
      if(request.method()==='POST' && request.headers()['idempotency-key']) {
        const body=request.postDataJSON();
        if(Object.keys(body).length===1 && body.expectedConsentVersion===1 && requests===0) {
          requests++;
          return route.continue();
        }
      }
      return route.fallback();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(45000);
    page.on('pageerror',()=>errors++);
    page.on('console',item=>{
      if(item.type()==='error' && !(optional.includes(item.location().url) && /404/.test(item.text()))) {
        errors++;
        failures.push({kind:'console',resource:/Failed to load resource/.test(item.text())});
      }
    });
    const refreshedInbox=reply=>refreshed && reply.request().method()==='GET'
      && reply.url().split('?')[0]===api+'/notifications/messages';
    page.on('response',reply=>{
      if (reply.url()===refresh && reply.request().method()==='POST') refreshed=true;
      if(reply.request().method()!=='GET') return;
      if(reply.status()===404 && optional.includes(reply.url())) empty.add(reply.url());
      else if(reply.status()>=400) {
        errors++;
        failures.push({status:reply.status(),path:new URL(reply.url()).pathname.replace(/\/[a-z0-9_.:-]{16,}/gi,'/:id')});
      }
      if(refreshedInbox(reply)) {
        messages.push(reply.json().then(body=>(body.data??body).filter(row=>row.messageId?.startsWith('lr-')).length)
          .catch(()=>-1));
      }
    });
    await page.goto(origin+(mobile?'/#/pages/login/login':'/login'),{waitUntil:'domcontentloaded'});
    const input=page.locator('input[name=identifier]:visible').first();
    await input.waitFor();
    assert.equal(new URL(page.url()).origin,origin);
    const auth=credentials(account.name);
    await input.fill(auth.identifier);
    await page.locator('input[name=password]:visible').first().fill(auth.password);
    const [signed]=await Promise.all([
      page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
      page.locator(mobile?'.login-submit':'button[type=submit]').first().click(),
    ]);
    assert(signed.ok());
    await page.waitForFunction(()=>!location.href.includes('/login'));
    await page.waitForLoadState('networkidle');
    messages.length=0;
    const [response,inbox]=await Promise.all([
      page.waitForResponse(r=>r.url()===refresh && r.request().method()==='POST'),
      page.waitForResponse(refreshedInbox),
      (async()=>{
        await page.goto(origin+(mobile?'/#/pages/settings/settings':'/messages'));
        if(granting) {
          const [reply]=await Promise.all([
            page.waitForResponse(r=>r.url()===api+'/notifications/local-review/consent' && r.request().method()==='PUT'),
            page.locator('[data-reminder-consent]:visible').click(),
          ]);
          assert.equal(reply.status(),200);
          const grant=(await reply.json()).data;
          assert(grant.granted===true && grant.version===1);
        }
      })(),
    ]);
    assert.equal(response.status(),200);
    assert.equal(inbox.status(),200);
    const result=(await response.json()).data;
    assert.equal(result.status,visible?'READY':'NO_DUE');
    const panel=page.locator('[data-local-review]:visible').first();
    await panel.locator('[data-reminder-refresh]:visible').waitFor();
    await panel.locator('[data-reminder-refresh]:not([disabled]):not([aria-disabled=true]):visible').waitFor();
    if(visible) await page.locator('[data-review-message]:visible').first().waitFor();
    if(mobile) {
      await page.locator('[data-account-privacy] .ap-actions .ap-button:visible').first().waitFor();
      assert.equal(await page.locator('[data-account-privacy] .ap-error').count(),0);
    }
    await page.waitForLoadState('networkidle');
    assert(messages.length>0 && await messages.at(-1)===Number(visible));
    assert.equal(await page.locator('[data-review-message]:visible').count(),Number(visible));
    assert.equal(empty.size,optional.length);
    assert.equal(requests,1);
    assert.equal(errors+blocked,0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const shot=visible?page.locator('[data-review-message]:visible').first():panel;
    const name=offset+'-'+index+'-'+app+'-'+(visible?'due':'hidden')+'.png';
    await shot.screenshot({path:join(folder,name),animations:'disabled'});
    return {app,visible,grantedHere:granting,status:result.status,requests,errors,blocked,optionalEmpty:empty.size};
  } catch(error) {
    error.browser={app,visible,requests,errors,blocked,failures:failures.slice(0,8),empty:empty.size,
      messages:await Promise.all(messages),line:error.stack?.match(/local-review-lifecycle-browser[.]mjs:(\d+)/)?.[1]};
    throw error;
  } finally { await browser.close(); }
}
