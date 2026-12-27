import { readFileSync, existsSync } from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { X509Certificate, createHash } from 'node:crypto';
import { currentMaterialDir } from '../redesign/r3-local-https/material-location.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const registry = JSON.parse(readFileSync(join(root, 'config/local-ports.json'), 'utf8'));
const host = registry.host;
const port = registry.services['iam-service'].port;
export const iamOrigin = 'https://' + host + ':' + port;
export const learnerOrigin = 'http://' + host + ':' + registry.services['learner-web-dev'].port;
export const gatewayOrigin = 'http://' + host + ':' + registry.services['api-gateway'].port;

export function localCertificate(directory = currentMaterialDir(root)) {
  if (!existsSync(directory)) return null;
  const meta = JSON.parse(readFileSync(join(directory, 'public.json'), 'utf8'));
  const ca = readFileSync(join(directory, 'test-ca.pem'));
  const cert = new X509Certificate(ca);
  const digest = createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  if (host !== '127.0.0.1' || meta.kind !== 'R3_LOCAL_IAM_TLS' || meta.port !== port || meta.host !== host
    || !cert.checkIP(host) || meta.spkiSha256 !== digest) throw new Error('IAM loopback certificate mismatch');
  return ca;
}

// Only the loopback IAM connection trusts this certificate. Never follow redirects or print bodies.
export function iamRequest(path, { method = 'GET', headers = {}, body, ca = localCertificate() } = {}) {
  if (!ca || !path.startsWith('/') || path.startsWith('//')) throw new Error('Local IAM TLS material and path required');
  const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path, method, ca, rejectUnauthorized: true,
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/json', ...headers,
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve(new Response(chunks.length ? Buffer.concat(chunks) : null, {
        status: res.statusCode, headers: res.headers,
      })));
    });
    req.on('error', reject);
    req.end(data);
  });
}
