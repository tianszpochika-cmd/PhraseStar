// The local UI owns the signed request, idempotency key and refresh. Never
// persist session data or change application services from the browser.
import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { gatewayOrigin, learnerOrigin, localCertificate } from './local-iam.mjs';
import { localBrowserContext, loginUrl } from './local-browser-policy.mjs';
import { root, readJson } from './windows/local.mjs';
import { credentials, route } from './local-skill-repair-fixtures.mjs';

const api=gatewayOrigin+'/api/v1'+route;
const ports=readJson(join(root,'config/local-ports.json'));
const h5Origin='http://'+ports.host+':'+ports.services['mobile-h5-dev'].port;
assert.equal(learnerOrigin,'http://127.0.0.1:18180');
assert.equal(h5Origin,'http://127.0.0.1:18183');
const progressResponse=r=>r.url()===api+'?include=progress' && r.request().method()==='GET';

export function launch() {
  const key=new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'});
  const pin=createHash('sha256').update(key).digest('base64');
  return chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin]});
}

export async function login(browser,user,app,counters) {
  const mobile=app==='h5';
  const origin=mobile ? h5Origin : learnerOrigin;
  const context=await localBrowserContext(browser,origin,{viewport:mobile ? {width:390,height:844} : {width:1280,height:860},
    reducedMotion:'reduce',hasTouch:mobile},()=>counters.blocked++);
  let permit;
  await context.route('**/*',route=>{
    const req=route.request();
    if (permit && req.method()==='POST' && req.url()===api && req.headers()['idempotency-key']) {
      const command=req.postDataJSON();
      if (Object.keys(command).length===Object.keys(permit).length
          && Object.keys(permit).every(key=>permit[key]===command[key])) {
        permit=undefined;
        counters.writes++;
        return route.continue();
      }
    }
    return route.fallback();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror',()=>counters.errors++);
  page.on('console',message=>{
    if (message.type()==='error') counters.errors++;
    if (message.type()==='warning') counters.warnings++;
  });
  page.on('response',r=>{
    if (r.status()>=400 && [gatewayOrigin,origin].includes(new URL(r.url()).origin)) {
      const path=new URL(r.url()).pathname.replace(/\/[a-z0-9_.:-]{18,}/gi,'/:id');
      counters.failed.push({app,status:r.status(),method:r.request().method(),path:/^\/[A-Za-z0-9_.:/-]+$/.test(path)?path:''});
    }
  });
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'),{waitUntil:'domcontentloaded'});
  const input=page.locator('input[name=identifier]:visible').first();
  await input.waitFor();
  assert.equal(new URL(page.url()).origin,origin);
  const {identifier,password}=credentials(user.name);
  await input.fill(identifier);
  await page.locator('input[name=password]:visible').first().fill(password);
  const [signed]=await Promise.all([
    page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click(),
  ]);
  assert(signed.ok());
  await page.waitForFunction(()=>!location.href.includes('/login'));
  await page.waitForLoadState('networkidle');
  const card=page.locator('[data-repair="CET4-'+user.question+'"]:visible').first();
  const visit=url=>page.goto(origin+url,{waitUntil:'domcontentloaded'});
  async function refresh(action) {
    const [response]=await Promise.all([page.waitForResponse(progressResponse),action()]);
    assert.equal(response.status(),200);
    const data=(await response.json()).data;
    assert(!/reference|answerRule|rulePin|materialPin|principal|submittedText/.test(JSON.stringify(data)));
    return data;
  }
  return {
    app, page, visit, refresh, close:()=>context.close(),
    async practice() {
      await visit(mobile?'/#/pages/not-open/not-open?feature=listening&localPractice=1':'/listening?localPractice=1');
      await page.locator('[data-skills-toggle]').waitFor();
      return refresh(()=>page.locator('[data-skills-toggle]').click());
    },
    async report() {
      return refresh(()=>visit(mobile?'/#/pages/b10-report/b10-report?view=daily&localPractice=1':'/b2/report?localPractice=1'));
    },
    async check(data,readOnly,output,step) {
      const item=data.progress.mistakes[0];
      await page.locator('[data-repair="CET4-'+user.question+'"][data-repair-state="'+item.state+'"]:visible').first().waitFor();
      assert.equal(await page.locator('[data-skill-progress-error]:visible').count(),0);
      assert.equal(await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(),0);
      assert.equal(await card.locator('[data-repair-submit]').count(),+(!readOnly && item.due));
      assert.equal(await card.locator('[data-repair-stem]').count(),+(!readOnly && item.due));
      if (!readOnly && item.due) {
        assert.equal((await card.locator('[data-repair-stem]').innerText()).trim(),item.exercise.stem);
        assert.equal(await card.locator('[data-repair-option]').count(),3);
      }
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await card.scrollIntoViewIfNeeded();
      await card.screenshot({path:join(output,user.label+'-'+app+'-'+step+'.png'),animations:'disabled'});
    },
    async submit(snapshot,option) {
      const item=snapshot.progress.mistakes[0];
      const body={action:'REPAIR',paper:'CET4',question:user.question,option,
        variantRef:item.variantRef,expectedRevision:snapshot.revision};
      await card.locator('[data-repair-option="'+option+'"]').click();
      permit=body;
      const [post,result]=await Promise.all([
        page.waitForResponse(r=>r.url()===api && r.request().method()==='POST'),
        refresh(()=>card.locator('[data-repair-submit]').click()),
      ]);
      assert.equal(post.status(),200);
      assert.equal(result.revision,snapshot.revision+1);
      await page.locator('[data-repair-feedback]:visible').first().waitFor();
      const key=await post.request().headerValue('idempotency-key');
      assert.match(key,/^[a-f0-9-]{36}$/);
      return {body,key,result};
    },
  };
}
