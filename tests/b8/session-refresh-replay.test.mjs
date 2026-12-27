import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../../packages/api-client/src/session-refresh.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
/** Each load is a freshly opened page; the storage is what survives a reload. */
const openPage = (() => { let n = 0; return () => import(`data:text/javascript;base64,${Buffer.from(`${outputText}\n//${n += 1}`).toString('base64')}`); })();

class HttpError extends Error { constructor(status) { super(String(status)); this.status = status; } }
const statusOf = (error) => error instanceof HttpError ? error.status : 0;

function browser() {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: (k) => { kept.delete(k); } };
  let n = 0;
  return { kept, newKey: () => `refresh-${n += 1}` };
}

/** The IAM rules that matter here: one rotation per key, the same answer for a repeat, and no second use of an old token. */
function iam() {
  const state = { cookie: 'r0', current: 'r0', revoked: false, results: new Map(), keys: [] };
  state.handle = (key) => {
    state.keys.push(key);
    const earlier = state.results.get(key);
    if (earlier) { if (earlier.presented !== state.cookie) throw new HttpError(409); return earlier.next; }
    if (state.revoked || state.cookie !== state.current) { state.revoked = true; throw new HttpError(401); }
    const next = `r${state.results.size + 1}`;
    state.results.set(key, { presented: state.cookie, next });
    state.current = next;
    return next;
  };
  state.send = async (key) => { const next = state.handle(key); state.cookie = next; return next; };
  return state;
}

test('a page reloaded before the reply arrives gets the same rotation again', async () => {
  const { kept, newKey } = browser(); const server = iam();
  const first = await openPage();
  await assert.rejects(first.refreshWithReplay(async (key) => { server.handle(key); throw new TypeError('Failed to fetch'); }, { newKey, statusOf }));
  assert.equal(kept.size, 1);
  const second = await openPage();
  assert.equal(await second.refreshWithReplay(server.send, { newKey, statusOf }), 'r1');
  assert.equal(server.revoked, false);
  assert.deepEqual(server.keys, ['refresh-1', 'refresh-1']);
  assert.equal(kept.size, 0);
});

test('two tabs that refresh together share one rotation', async () => {
  const { newKey } = browser(); const server = iam();
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const slow = async (key) => { const next = server.handle(key); await gate; server.cookie = next; return next; };
  const one = (await openPage()).refreshWithReplay(slow, { newKey, statusOf });
  const two = (await openPage()).refreshWithReplay(slow, { newKey, statusOf });
  release();
  assert.deepEqual(await Promise.all([one, two]), ['r1', 'r1']);
  assert.equal(server.revoked, false);
});

test('a key left behind after the cookie changed is replaced, not repeated forever', async () => {
  const { kept, newKey } = browser(); const server = iam();
  const first = await openPage();
  await assert.rejects(first.refreshWithReplay(async (key) => { server.cookie = server.handle(key); throw new TypeError('page closed'); }, { newKey, statusOf }));
  assert.equal(await (await openPage()).refreshWithReplay(server.send, { newKey, statusOf }), 'r2');
  assert.equal(server.revoked, false);
  assert.equal(kept.size, 0);
});

test('an answered refusal clears the key and is not retried', async () => {
  const { kept, newKey } = browser(); let calls = 0;
  const page = await openPage();
  for (const status of [401, 429, 503]) {
    await assert.rejects(page.refreshWithReplay(async () => { calls += 1; throw new HttpError(status); }, { newKey, statusOf }), { status });
    assert.equal(kept.size, 0);
  }
  assert.equal(calls, 3);
});

test('only the request key is stored, and a page without storage still works', async () => {
  assert.doesNotMatch(source, /accessToken|refreshToken/);
  browser(); delete globalThis.localStorage;
  const server = iam();
  assert.equal(await (await openPage()).refreshWithReplay(server.send, { newKey: () => 'k', statusOf }), 'r1');
});

test('no client forgets the session because a refresh got no reply', async () => {
  const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
  assert.match(await read('apps/learner-web/src/stores/session.ts'), /clear\(\)\n\s+if \(interrupted\(error\)\) markSessionHint\(\)/);
  assert.match(await read('apps/admin-web/src/stores/admin.ts'), /this\.clear\(\)\n\s+if \(interrupted\(error\)\) markAdminSessionHint\(\)/);
  const mobile = await read('apps/mobile/src/stores/session.ts');
  assert.match(mobile, /refreshInterrupted = isInterrupted\(error\)\n\s+endLocally\(refreshInterrupted\)/);
  assert.match(mobile, /if \(canResume && !isNativeAppRuntime\(\)\) markMobileSessionHint\(\)/);
  // A rate-limited reply says nothing about the session either.
  for (const path of ['apps/learner-web/src/stores/session.ts', 'apps/admin-web/src/stores/admin.ts']) assert.match(await read(path), /error\.status === 429 \|\| error\.status >= 500/, path);
  assert.match(mobile, /status === 0 \|\| status === 429 \|\| status >= 500/);
  for (const app of ['learner-web', 'admin-web', 'mobile']) {
    const auth = await read(`apps/${app}/src/auth/gateway-auth.ts`);
    assert.match(auth, /refreshWithReplay\(\(key\) =>/, app);
  }
});

test('a native app keeps the attempt in the store it passes, not in localStorage', async () => {
  const { kept, newKey } = browser();
  const native = new Map();
  const store = { getItem: (k) => native.get(k) ?? null, setItem: (k, v) => { native.set(k, v); }, removeItem: (k) => { native.delete(k); } };
  const first = await openPage();
  await assert.rejects(first.refreshWithReplay(async () => { throw new HttpError(0); }, { newKey, statusOf, store }));
  assert.equal(native.size, 1);
  assert.equal(kept.size, 0);
  const sent = [];
  const relaunched = await openPage();
  assert.equal(await relaunched.refreshWithReplay(async (key) => { sent.push(key); return 'ok'; }, { newKey, statusOf, store }), 'ok');
  assert.deepEqual(sent, ['refresh-1']);
  assert.equal(native.size, 0);
});

test('browser lock covers the attempt read and the reply, with no retry on refusal',async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  t.after(()=>{
    if(original) Object.defineProperty(globalThis,'navigator',original)
    else delete globalThis.navigator
    delete globalThis.localStorage
  })
  const {kept,newKey}=browser()
  const server=iam()
  let queue=Promise.resolve(),busy=0,peak=0,locks=0
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{
    request(name,options,action){
      assert.equal(name,'yx.iam.cookie-rotation')
      assert.equal(options.mode,'exclusive')
      locks++
      const job=queue.then(action)
      queue=job.catch(()=>{})
      return job
    },
  }}})
  const a=await openPage(),b=await openPage()
  const rotate=async key=>{
    busy++;peak=Math.max(peak,busy)
    const value=server.handle(key)
    await new Promise(resolve=>setTimeout(resolve,10))
    server.cookie=value
    busy--
    return value
  }
  assert.deepEqual(await Promise.all([a,b,a,b].map(tab=>tab.refreshWithReplay(rotate,{newKey,statusOf}))),
    ['r1','r2','r3','r4'])
  assert.equal(peak,1)
  assert.equal(server.revoked,false)
  assert.equal(kept.size,0)
  let sends=0
  await assert.rejects(a.refreshWithReplay(async()=>{sends++;throw new HttpError(401)},{newKey,statusOf}),{status:401})
  assert.equal(sends,1)
  assert.equal(locks,5)
  assert.equal(kept.size,0)
  assert.equal(await b.refreshWithReplay(server.send,{newKey,statusOf,store:globalThis.localStorage}),'r5')
  assert.equal(locks,5)
})
