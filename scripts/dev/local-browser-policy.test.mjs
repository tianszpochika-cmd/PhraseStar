import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { gatewayOrigin, learnerOrigin } from './local-iam.mjs';
import { localBrowserContext, loginUrl, permittedRequest, onboardingDiagnostics } from './local-browser-policy.mjs';

const request = (target, method = 'POST', data = '{}') => ({
  url: () => target, method: () => method, postData: () => data,
});
const allow = (...args) => permittedRequest(request(...args), learnerOrigin);

test('L36 expected first-visit responses do not hide runtime errors or other failures',()=>{
  let onMessage;
  const collector=onboardingDiagnostics({on:(event,handler)=>{assert.equal(event,'console');onMessage=handler}});
  const target=gatewayOrigin+'/api/v1/learner/targets';
  const send=(status,url=target)=>onMessage({type:()=>'error',location:()=>({url}),
    text:()=>typeof status==='string'?status:'Failed to load resource: the server responded with a status of '+status});
  send(404);
  collector.expected({url:()=>target,status:()=>404,request:()=>request(target,'GET')});
  send(403);
  send(404,target+'/other');
  send('Unexpected rendering failure');
  send(503);
  onMessage({type:()=>'warning'});
  assert.deepEqual(collector.report(),{networkNotices:1,consoleErrors:4,consoleWarnings:1});
});

test('L46 password submission is confined to the exact TLS login URL', () => {
  assert.equal(allow(loginUrl), true);
  for (const url of [
    'https://never-send.invalid/api/v1/auth/login',
    loginUrl.replace('https:', 'http:'),
    loginUrl.replace('127.0.0.1', 'localhost'),
    loginUrl + '?redirect=https://never-send.invalid',
    learnerOrigin + '/api/v1/auth/login',
    gatewayOrigin + '/api/v1/auth/login',
    gatewayOrigin + '/api/v1/somewhere',
    gatewayOrigin + '/api/v1/auth/token/refresh',
  ]) assert.equal(allow(url, 'POST', '{"identifier":"synthetic"}'), false);
  assert.equal(allow(gatewayOrigin + '/api/v1/learning/today', 'GET'), true);
  assert.equal(allow(learnerOrigin + '/login', 'GET'), true);
  assert.equal(allow('http://127.0.0.1:13306/', 'GET'), false);
  assert.equal(allow('https://never-send.invalid/metrics', 'GET'), false);
});

test('the browser guard blocks service workers and aborts a foreign request before continuing any network operation', async () => {
  let route, blocked = 0, continued = 0, aborted = 0;
  const fakeBrowser = {
    async newContext(options) {
      assert.equal(options.serviceWorkers, 'block');
      return {
        async addInitScript() {},
        async routeWebSocket() {},
        async route(pattern, handler) { assert.equal(pattern, '**/*'); route = handler; },
      };
    },
  };
  await localBrowserContext(fakeBrowser, learnerOrigin, { serviceWorkers: 'allow' }, () => blocked++);
  await route({
    request: () => request('https://never-send.invalid/api/v1/auth/login'),
    abort: () => aborted++,
    continue: () => continued++,
  });
  assert.deepEqual([blocked, aborted, continued], [1, 1, 0]);
});

test('Edge rejects foreign document requests at the context boundary', async () => {
  // This probe has no credentials or payload and uses a reserved, non-resolving hostname.
  const browser = await chromium.launch({ channel: process.env.PHRASESTAR_BROWSER ?? 'msedge', headless: true });
  try {
    let blocked = 0;
    const context = await localBrowserContext(browser, learnerOrigin, {}, () => blocked++);
    const page = await context.newPage();
    await assert.rejects(page.goto('https://never-send.invalid/'), /ERR_BLOCKED_BY_CLIENT/);
    assert.equal(blocked, 1);
    assert.equal(context.serviceWorkers().length, 0);
  } finally { await browser.close(); }
});
