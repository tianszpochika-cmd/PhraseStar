// Isolated Vite development bridge. No browser-controlled host, capability, owner or role.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { root, safeDirectory, secureLocalDirectory } from './windows/local.mjs';
import { confirmReview, reviewSource } from '../../packages/domain/src/local-ai/review-source.mjs';

const { host, services } = JSON.parse(readFileSync(join(root, 'config/local-ports.json'), 'utf8'));
if (host !== '127.0.0.1') throw new Error('Loopback required');
const origin = service => 'http://' + host + ':' + services[service].port;
const directory = join(root, '.runtime', 'phase2-ui');
const accounts = { alpha: 'learner', beta: 'learner45', editor: 'editor' };
const base = '/__local_ai';
const turn = /^\/turns\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/(events|suggestion))?$/;
// Keep Vite's existing exclusions and disallow all .runtime files, including imported raw URLs.
export const localAiDeny = ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.runtime/**'];

function privateJson(name) {
  safeDirectory(join(root, '.runtime'));
  safeDirectory(directory);
  const file = join(directory, name + '.json');
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > 1024) throw new Error('Invalid local metadata');
  return JSON.parse(readFileSync(file, 'utf8'));
}

function principalDigest(data) {
  if (![data?.principalId, data?.tenantId, data?.sessionId].every(v => typeof v === 'string' && v.trim())
    || data.status !== 'ACTIVE' || data.adultGate?.status !== 'PASSED'
    || data.adultGate?.learningAccess !== 'ELIGIBLE' || data.consentState?.accepted !== true
    || !Array.isArray(data.permissions)) return null;
  return createHash('sha256').update(JSON.stringify([data.tenantId, data.principalId])).digest('hex');
}

export function identify(data, bindings, app) {
  const digest = principalDigest(data);
  if (!digest) return null;
  const slots = Object.keys(accounts).filter(slot => bindings?.[slot] === digest);
  if (slots.length !== 1) return null;
  const [slot] = slots;
  if (app === 'admin') return slot === 'editor' && data.permissions.includes('admin.content.write') ? slot : null;
  return app === 'learner' && slot !== 'editor' && data.permissions.includes('learning.plan.read') ? slot : null;
}

async function bind() {
  // The synthetic account CLI is ESM. Keep it out of Vite's CJS config bundle.
  const cli = pathToFileURL(join(root, 'scripts/dev/local-learner.mjs'));
  const { localClient } = await import(cli.href);
  const bindings = {};
  for (const [slot, name] of Object.entries(accounts)) {
    const files = ['.registered', '.json'].map(ext => join(root, '.runtime/local-accounts', name + ext));
    if (!files.every(file => lstatSync(file).isFile())) throw new Error('Pre-existing synthetic fixtures required');
    const client = localClient();
    try {
      await client.start(name);
      const data = await client.call('GET', '/iam/principal/me');
      bindings[slot] = principalDigest(data);
      if (identify(data, bindings, slot === 'editor' ? 'admin' : 'learner') !== slot)
        throw new Error('Ineligible synthetic ' + slot + ' identity');
    } finally {
      await client.finish();
    }
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  secureLocalDirectory(directory);
  try {
    writeFileSync(join(directory, 'subjects.json'), JSON.stringify(bindings), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST' || JSON.stringify(privateJson('subjects')) !== JSON.stringify(bindings))
      throw new Error('Unexpected existing binding');
  }
  console.log('Verified two synthetic learners and one local editor.');
}

export function routeAllowed(method, path) {
  if (method === 'POST') return path === '/turns';
  if (method === 'GET' && ['/knowledge', '/courses', '/history', '/audit'].includes(path)) return true;
  if (method === 'DELETE' && ['/history', '/consent'].includes(path)) return true;
  if (method === 'DELETE' && /^\/history\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(path)) return true;
  const match = path.match(turn);
  return !!match && ((method === 'GET' && match[1] !== 'suggestion')
    || (method === 'DELETE' && match[1] !== 'events'));
}

async function verifySession(authorization, signal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(origin('api-gateway') + '/api/v1/iam/principal/me', {
        headers: { Authorization: authorization, 'x-client-platform': 'web', Accept: 'application/json' },
        signal: AbortSignal.any([AbortSignal.timeout(5000), signal]), redirect: 'error',
      });
      if (attempt || ![502, 503, 504].includes(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (attempt || signal.aborted) throw error;
    }
    // Retry only the read-only gateway lookup. Never replay an AI write or override a denial.
    await wait(200, undefined, { signal });
  }
}

// Source is re-read using the same identity the gateway has just authorized. Never trust
// a client-supplied skill label, wrong count, deadline, or an unconfirmed preview.
export async function verifyReview(body, slot, read, benchmark) {
  if (slot !== 'alpha' && slot !== 'beta') return 403;
  if (benchmark) {
    return slot === 'beta' && ['positive', 'counterexample', 'blocked'].includes(body?.benchmark)
      && isDeepStrictEqual(body, { task: 'review', benchmark: body.benchmark }) ? 200 : 403;
  }
  if (body?.confirmation?.confirmed !== true || body.confirmation.source !== 'local-skills-v1'
    || ![5, 15, 30, 45].includes(body.minutes)) return 403;
  try {
    const response = await read();
    if (!response.ok) {
      await response.body?.cancel();
      return [401,403,429].includes(response.status) ? response.status : 503;
    }
    const verified = reviewSource(await response.json());
    if (!verified.snapshot.length || !isDeepStrictEqual(confirmReview(verified, body.minutes), body)) return 409;
    return 200;
  } catch {
    return 503;
  }
}

export function localAiProxy(app) {
  const expected = origin(app === 'admin' ? 'admin-web-dev' : 'learner-web-dev');
  return {
    name: 'local-ai-loopback', apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith(base)) return next();
        const path = req.url.slice(base.length);
        const { headers, method } = req;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        function fail(code) {
          if (res.headersSent || res.destroyed) return res.destroy();
          res.writeHead(code, { 'Content-Type': 'application/json' });
          res.end('{"detail":"local_ai_request_denied"}');
        }
        if (req.socket.remoteAddress !== host || 'http://' + headers.host !== expected
          || headers['sec-fetch-site'] !== 'same-origin'
          || (headers.origin !== expected && (method !== 'GET' || headers.origin !== undefined))
          || !routeAllowed(method, path) || headers['x-local-session'] || headers['transfer-encoding']) return fail(403);
        const authorization = headers.authorization;
        if (!/^Bearer [a-zA-Z0-9_.-]{16,8192}$/.test(authorization ?? '')) return fail(401);
        const outbound = {};
        if (method !== 'GET') {
          const key = headers['idempotency-key'];
          if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key ?? '')) return fail(422);
          outbound['Idempotency-Key'] = key;
        }
        const abort = new AbortController();
        res.once('close', () => abort.abort());
        try {
          let body, submission;
          if (method === 'POST') {
            if (headers['content-type'] !== 'application/json' || !/^\d{1,4}$/.test(headers['content-length'] ?? '')
              || Number(headers['content-length']) > 4096) return fail(413);
            const pieces = [];
            for await (const chunk of req) pieces.push(chunk);
            body = Buffer.concat(pieces);
            try { submission = JSON.parse(body.toString('utf8')); } catch { return fail(422); }
            if ((app === 'admin') !== (submission?.task === 'content')) return fail(403);
            outbound['Content-Type'] = 'application/json';
          }
          const principal = await verifySession(authorization, abort.signal);
          if (!principal.ok) {
            await principal.body?.cancel();
            return fail([401, 403, 429].includes(principal.status) ? principal.status : 503);
          }
          const slot = identify((await principal.json()).data, privateJson('subjects'), app);
          if (!slot) return fail(403);
          if (submission?.task === 'review') {
            const qa = process.env.VITE_LOCAL_AI_BENCHMARK === '1' && privateJson('control').benchmark === true;
            const verified = await verifyReview(submission, slot, () =>
              fetch(origin('api-gateway') + '/api/v1/assessment/local-skills?include=progress', {
                headers: { Authorization: authorization, 'x-client-platform': 'web', Accept: 'application/json' },
                redirect: 'error', cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
              }), qa);
            if (verified !== 200) return fail(verified);
            body = Buffer.from(JSON.stringify(submission));
          }
          const key = privateJson('sessions')[slot];
          if (!/^[A-Za-z0-9_-]{32,96}$/.test(key ?? '')) return fail(503);
          outbound['X-Local-Session'] = key;
          const response = await fetch(origin('ai-orchestrator') + '/internal/v1/local-ai' + path, {
            method, body, headers: outbound, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(195000)]),
            redirect: 'error',
          });
          if (!response.ok) {
            await response.body?.cancel();
            return fail(response.status === 401 ? 503 : response.status);
          }
          if (response.status === 204) { res.writeHead(204); res.end(); return; }
          const media = path.endsWith('/events') ? 'text/event-stream' : 'application/json';
          if (!response.body || response.headers.get('content-type')?.split(';')[0] !== media) return fail(502);
          res.writeHead(response.status, { 'Content-Type': media + '; charset=utf-8' });
          await pipeline(Readable.fromWeb(response.body), res);
        } catch { fail(503); }
      });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--bind') throw new Error('Expected --bind');
  bind().catch(error => { console.error(error.message); process.exitCode = 1; });
}
