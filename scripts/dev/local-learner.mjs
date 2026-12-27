// Local acceptance fixtures only. Never log response bodies, cookies, passwords or tokens.
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { iamRequest, gatewayOrigin, iamOrigin, learnerOrigin, localCertificate } from './local-iam.mjs';
import { secureLocalDirectory } from './windows/local.mjs';

const dir = fileURLToPath(new URL('../../.runtime/local-accounts/', import.meta.url));
const device = { deviceType: 'WEB', clientVersion: 'local-test', deviceName: 'Local QA' };
const required = { TERMS: 'ACCOUNT_TERMS', PRIVACY: 'PRIVACY_NOTICE', ADULT_LEARNING: 'ADULT_LEARNING_ELIGIBILITY' };
export function requiredDocuments(principal) {
  const docs = principal?.publishedConsentDocuments ?? principal?.principal?.publishedConsentDocuments;
  if (!Array.isArray(docs) || docs.length !== 3) throw new Error('Missing local consent publications');
  return Object.entries(required).map(([type, purpose]) => {
    const doc = docs.find(item => item.type === type && item.purpose === purpose);
    if (doc?.documentVersion !== 'local-acceptance-v1' || !doc.bodyText?.startsWith('本地验收样例')
      || createHash('sha256').update(doc.bodyText).digest('hex') !== doc.documentDigest) {
      throw new Error('Unexpected candidate consent publication');
    }
    return { type, decision: 'ACCEPTED', version: doc.documentVersion, expectedDocumentDigest: doc.documentDigest };
  });
}

function readFixtureFile(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096) throw new Error('Unsafe local fixture file');
  return readFileSync(file, 'utf8');
}

function fixture(name) {
  if (!/^[a-z][a-z0-9-]{0,23}$/.test(name)) throw new Error('Invalid local fixture name');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  secureLocalDirectory(dir);
  const file = join(dir, name + '.json');
  const credentials = { identifier: 'lab-' + name + '-' + randomBytes(5).toString('hex') + '@local.invalid',
    password: 'Qa!' + randomBytes(22).toString('base64url') + '7' };
  try {
    writeFileSync(file, JSON.stringify(credentials), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  let credentialsOnDisk;
  try { credentialsOnDisk = JSON.parse(readFixtureFile(file)); }
  catch { throw new Error('Unreadable local acceptance fixture'); }
  const { identifier, password } = credentialsOnDisk ?? {};
  if (typeof identifier !== 'string' || !identifier.startsWith('lab-' + name + '-')
    || !/^lab-[a-z0-9-]+@local\.invalid$/.test(identifier) || typeof password !== 'string' || password.length < 20) {
    throw new Error('Invalid synthetic fixture');
  }
  return { identifier, password, device };
}

// Browser registration must be performed through the product, never by start().
// Only mint a new, single-use local account. Do not adopt an existing alias.
export function newBrowserLearner(surface) {
  if(!['web','h5'].includes(surface))throw new Error('Unsupported learner surface');
  const alias='join-'+surface+'-'+randomBytes(6).toString('hex');
  const marker=join(dir,alias+'.registered');
  if(existsSync(marker)||existsSync(join(dir,alias+'.json')))throw new Error('Fixture already in use');
  const {identifier,password}=fixture(alias);
  function registered(response) {
    if(response.status()!==201||response.request().method()!=='POST'
        ||response.url()!==iamOrigin+'/api/v1/auth/register')throw new Error('No IAM registration receipt');
    const payload=response.request().postDataJSON();
    if(payload.identifier!==identifier||payload.password!==password)throw new Error('Unexpected registration request');
    writeFileSync(marker,identifier,{flag:'wx',mode:0o600});
  }
  return {alias,identifier,password,registered};
}

export function localClient({correlate=false}={}) {
  const ca = localCertificate();
  if (!ca) throw new Error('Prepare local IAM HTTPS first');
  let token, cookie;
  const calls = [];
  async function call(method, route, body, accepted = [200], key = randomUUID(), ifMatch, confirmation, page = false) {
    const auth = route.startsWith('/auth/');
    if (!/^\/[a-z][a-z0-9-]*\//.test(route) || route.includes('..')) throw new Error('Invalid local path');
    const headers = { Origin: learnerOrigin, 'x-client-platform': 'web', Accept: 'application/json' };
    if (correlate) {
      headers['X-Request-Id']='req-'+randomUUID().replaceAll('-','');
      headers['X-Trace-Id']=randomUUID().replaceAll('-','');
    }
    if (method !== 'GET') headers['Idempotency-Key'] = key;
    if (confirmation) {
      if (!/^\/admin\/ops\/tickets\/[^/]+\/transitions$/.test(route)) throw new Error('Unexpected confirmation target');
      headers['X-Confirmation-Token'] = confirmation;
    }
    if (ifMatch !== undefined) {
      if (method==='POST' && route==='/learning/plans:replan') {
        if (typeof ifMatch!=='string'||!/^[1-9][0-9]{0,14}$/.test(ifMatch)
            ||body?.baseStateVersion!==Number(ifMatch))throw new Error('Expected the exact plan version');
        headers['If-Match']=ifMatch;
      } else {
        if (!/^[0-9a-f]{64}$/.test(ifMatch)) throw new Error('Expected a preview digest');
        headers['If-Match'] = '"' + ifMatch + '"';
      }
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    if (auth && cookie) headers.Cookie = cookie;
    const path = '/api/v1' + route;
    const started=performance.now();
    const response = auth ? await iamRequest(path, { body, ca, method, headers })
      : await fetch(gatewayOrigin + path, { method, headers, body: JSON.stringify(body), redirect: 'error',
        signal: AbortSignal.timeout(15000) });
    const payload = await response.json().catch(() => null);
    calls.push({ method, route: route.replace(/\/[a-z0-9-]{24,}/gi, '/:id'), status: response.status });
    if (correlate) {
      // Only keep the IDs minted here. Arbitrary response headers never enter a test report.
      const requestId=headers['X-Request-Id'],traceId=headers['X-Trace-Id'];
      Object.assign(calls.at(-1),{requestId,traceId,elapsedMs:Math.round(performance.now()-started),
        echoed:response.headers.get('x-request-id')===requestId&&response.headers.get('x-trace-id')===traceId});
    }
    const code = payload?.error?.code;
    if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(code)) calls.at(-1).code = code;
    if (!accepted.includes(response.status)) throw new Error(method + ' ' + calls.at(-1).route + ' HTTP ' + response.status);
    if (auth && response.ok && ['/auth/login','/auth/register','/auth/token/refresh'].includes(route)) {
      const set = response.headers.get('set-cookie') ?? '';
      const next = set.split(';')[0];
      if (!payload?.data?.accessToken || payload.data.refreshToken || !/;\s*Secure\b/i.test(set)
        || !/;\s*HttpOnly\b/i.test(set) || !/;\s*SameSite=/i.test(set)
        || !next || (route.endsWith('/refresh') && next === cookie)) throw new Error('Invalid web session rotation');
      token = payload.data.accessToken;
      cookie = next;
    }
    if (route === '/auth/logout' && response.ok) token = undefined;
    if (page) return payload;
    return payload && Object.hasOwn(payload, 'data') ? payload.data : payload;
  }
  async function start(name, { verifyRegistrationReplay = false } = {}) {
    const body = fixture(name);
    const marker = join(dir, name + '.registered');
    let registered = false;
    try {
      registered = readFixtureFile(marker) === body.identifier;
      if (!registered) throw new Error('Registration marker mismatch, select a fresh fixture name');
    }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!registered) {
      const key = randomUUID();
      await call('POST', '/auth/register', body, [201,409], key);
      if (calls.at(-1).status === 201) {
        if (verifyRegistrationReplay) {
          const before = await call('GET', '/iam/principal/me');
          token = cookie = undefined;
          await call('POST', '/auth/register', body, [201], key);
          const after = await call('GET', '/iam/principal/me');
          if (!before.principalId || before.principalId !== after.principalId || before.sessionId !== after.sessionId)
            throw new Error('Registration was not replayed');
        }
        await call('POST', '/auth/logout', { allDevices: false });
      }
      token = cookie = undefined;
    }
    await call('POST', '/auth/login', body);
    if (!registered) writeFileSync(marker, body.identifier, { flag: 'wx', mode: 0o600 });
  }
  async function qualify() {
    const state = await call('GET', '/iam/principal/me');
    if (state?.status === 'ACTIVE' && state?.consentState?.accepted === true) {
      await call('POST', '/auth/token/refresh');
      return;
    }
    await call('POST', '/iam/adult-gate', { confirmed: true, birthYear: 1995, policyVersion: 'b30-adult-v1' });
    const current = await call('GET', '/iam/principal/me');
    for (const doc of requiredDocuments(current)) await call('PUT', '/iam/consents', doc);
    await call('POST', '/auth/token/refresh');
    const consents = await call('GET', '/iam/consents');
    if (!Object.keys(required).every(type => consents?.items?.some(item => item.type === type && item.decision === 'ACCEPTED'))) {
      throw new Error('Missing consent readback');
    }
  }
  async function finish() {
    if (!token) return;
    await call('POST', '/auth/logout', { allDevices: false });
    await call('POST', '/auth/token/refresh', undefined, [401]);
    cookie = undefined;
  }
  async function reauthenticate(name, purposeCode) {
    if (!token || !['DATA_EXPORT','ACCOUNT_DELETION','ACCOUNT_DELETION_CANCEL'].includes(purposeCode))
      throw new Error('Unsupported local confirmation');
    const { password } = fixture(name);
    const confirmation = await call('POST', '/auth/reauthentications', {password,purposeCode}, [200,201]);
    if (!confirmation?.reauthenticationRef) throw new Error('Missing confirmation receipt');
    return confirmation.reauthenticationRef;
  }
  const readPage = (route) => call('GET',route,undefined,[200],undefined,undefined,undefined,true);
  return { call, start, qualify, finish, calls, reauthenticate, readPage };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = localClient();
  try {
    const [name = 'learner', ...options] = process.argv.slice(2);
    if (options.some(x => x !== '--adult-fixture')) throw new Error('Unknown fixture option');
    await client.start(name);
    if (options.includes('--adult-fixture')) await client.qualify();
    else await client.call('POST', '/auth/token/refresh');
    await client.call('GET', '/iam/principal/me');
    await client.finish();
    console.log(JSON.stringify({ result: 'PASS', fixture: name, calls: client.calls }));
  } catch (error) {
    await client.finish().catch(() => {});
    console.error(JSON.stringify({ result: 'FAIL', error: error.message, calls: client.calls }));
    process.exitCode = 1;
  }
}
