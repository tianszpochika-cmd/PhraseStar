// L48: a small read-only sample, deliberately not a capacity estimate. No credentials,
// user paths, caller-supplied target, redirects, retries or write requests.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { iamRequest, localCertificate } from './local-iam.mjs';
import { root, run, readJson, checkDocker, containers } from './windows/local.mjs';

const registry = readJson(path.join(root, 'config/local-ports.json'));
const manifest = readJson(path.join(root, 'config/v2-runtime-services.json'));
const services = manifest.services.filter(item => item.profile !== 'legacy-compatibility');
const targets = [
  ...services.map(item => [item.portKey, (item.healthBasePath ?? '') + item.healthPath, 'ready']),
  ['learner-web-dev', '/login', 'html'], ['admin-web-dev', '/login', 'html'],
  ['official-site-dev', '/', 'html'], ['mobile-h5-dev', '/', 'html'],
  ['minio-api', '/minio/health/live', 'live'], ['iam-service', '/api/v1/auth/jwks', 'jwks'],
  ['api-gateway', '/api/v1/public/commerce/catalog', 'catalog'],
];
const round = n => Math.round(n * 100) / 100;
const mib = bytes => round(bytes / 1024 ** 2);

function readiness() {
  run(process.execPath, ['scripts/check-local-infra.mjs', '--require-healthy']);
  const smoke = JSON.parse(run(process.execPath, ['scripts/dev/local-runtime-smoke.mjs']));
  assert(smoke.result === 'PASS' && smoke.checks.length === services.length + 9);
  return smoke.checks.length;
}

export function distribution(rows) {
  if (!rows.length) return null;
  const sorted = rows.map(row => row.ms).sort((a, b) => a - b);
  const percentile = fraction => round(sorted[Math.ceil(fraction * rows.length) - 1]);
  const errors = rows.filter(row => row.outcome !== 'ok').length;
  return { samples: rows.length, errors, errorPct: round(errors * 100 / rows.length),
    p50Ms: percentile(0.50), p95Ms: percentile(0.95), p99Ms: percentile(0.99) };
}

export function heapKiB(output) {
  const [header, values] = output.trim().split(/\r?\n/).map(line => line.trim().split(/\s+/));
  const parts = ['S0U', 'S1U', 'EU', 'OU'].map(name => Number(values[header.indexOf(name)]));
  assert(parts.every(Number.isFinite));
  return parts.reduce((a, b) => a + b);
}

export function kafkaLag(output) {
  const lines = output.split(/\r?\n/).map(line => line.trim().split(/\s+/))
    .filter(fields => fields.length >= 6 && /^\d+$/.test(fields[2]));
  const known = lines.map(fields => fields[5]).filter(n => /^\d+$/.test(n)).map(Number);
  return { knownPartitions: known.length, unknownPartitions: lines.length - known.length,
    summedOffsets: known.length ? known.reduce((a, b) => a + b) : null };
}

function sampleJvm() {
  if (process.platform !== 'win32') return null;
  const ports = services.map(s => registry.services[s.portKey].port);
  assert(ports.every(Number.isInteger));
  const command = '$ports=@(' + ports.join(',') + '); ' +
    'Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 | Where-Object { $_.LocalPort -in $ports } | ' +
    'ForEach-Object { Get-Process -Id $_.OwningProcess } | Where-Object ProcessName -eq java | ' +
    'Select-Object Id,WorkingSet64 | ConvertTo-Json -Compress';
  const rows = JSON.parse(run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]));
  assert.equal(rows.length, ports.length);
  const temp = process.env.ENGLISHFLOW_JAVA_TEMP_DIR || 'C:\\Temp';
  let observed = 0, used = 0;
  for (const item of rows) {
    try {
      const output = run('jstat', ['-gc', String(item.Id)],
        { env: { ...process.env, TEMP: temp, TMP: temp }, timeout: 5000 });
      used += heapKiB(output);
      observed++;
    } catch { /* Report missing JVM telemetry separately. */ }
  }
  return { instances: rows.length, workingSetMiB: mib(rows.reduce((sum, item) => sum + item.WorkingSet64, 0)),
    heapSamples: observed, heapUsedMiB: observed ? round(used / 1024) : null };
}

function snapshot() {
  const data = { availableMiB: mib(os.freemem()), jvm: sampleJvm(), mysqlSlowQueries: null, kafka: null };
  if (process.platform === 'win32') {
    checkDocker();
    const { mysql, kafka } = containers(['mysql', 'kafka']);
    try {
      const rows = run('docker', ['exec', mysql.id, 'sh', '-ec',
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot --batch --skip-column-names -e "$1"', '--',
        "SHOW GLOBAL STATUS LIKE 'Slow_queries'; SELECT @@global.long_query_time;"]);
      const [key, count, threshold] = rows.split(/\s+/);
      if (key === 'Slow_queries' && Number.isFinite(+count) && Number.isFinite(+threshold)) {
        data.mysqlSlowQueries = { count: +count, thresholdSeconds: +threshold };
      }
    } catch { /* Do not print SQL or process output on failure. */ }
    try {
      data.kafka = kafkaLag(run('docker', ['exec', kafka.id, '/opt/kafka/bin/kafka-consumer-groups.sh',
        '--bootstrap-server', '127.0.0.1:9092', '--all-groups', '--describe'], { timeout: 20_000 }));
    } catch { /* Optional telemetry. */ }
  }
  return data;
}

async function measure([key, route, kind], ca) {
  const start = performance.now();
  let outcome = 'ok';
  try {
    const response = key === 'iam-service' ? await iamRequest(route, { ca })
      : await fetch('http://127.0.0.1:' + registry.services[key].port + route,
        { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000) });
    const body = await response.text();
    if (response.status !== 200) outcome = 'HTTP_' + response.status;
    else if (kind === 'html' && !/<html\b/i.test(body)) outcome = 'missing_html';
    else if (kind === 'ready' && JSON.parse(body).status !== 'UP') outcome = 'not_ready';
    else if (kind === 'catalog' && !Array.isArray(JSON.parse(body).plans)) outcome = 'invalid_catalog';
    else if (kind === 'jwks') {
      const data = JSON.parse(body);
      if (!(data.keys ?? data.data?.keys)?.length) outcome = 'no_public_key';
    }
  } catch (err) { outcome = err.name === 'TimeoutError' ? 'timeout' : 'request_failed'; }
  return { key, kind, outcome, ms: performance.now() - start };
}

async function stage(concurrency, ca) {
  const plan = Array.from({ length: 5 }, () => targets).flat();
  const rows = [];
  const start = performance.now();
  for (let offset = 0; offset < plan.length; offset += concurrency) {
    const wave = await Promise.all(plan.slice(offset, offset + concurrency).map(t => measure(t, ca)));
    rows.push(...wave);
    if (wave.some(row => row.outcome === 'HTTP_429') || rows.filter(row => row.outcome !== 'ok').length >= 3) break;
    if (offset + concurrency < plan.length) await wait(200);
  }
  const wallMs = performance.now() - start;
  const failed = rows.filter(row => row.outcome !== 'ok').map(({ key, outcome }) => ({ key, outcome }));
  return { concurrency, ...distribution(rows), elapsedMs: round(wallMs),
    pacedRequestsPerSecond: round(rows.length * 1000 / wallMs), failed,
    byType: Object.fromEntries([...new Set(rows.map(row => row.kind))].map(kind =>
      [kind, distribution(rows.filter(row => row.kind === kind))])) };
}

async function main() {
  assert.equal(process.argv.length, 2, 'No host or load overrides accepted');
  assert.equal(registry.host, '127.0.0.1');
  assert(!process.env.DOCKER_HOST, 'Use a local Docker socket');
  const context = run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  assert(context.startsWith('npipe:////./pipe/') || context.startsWith('unix:///'), 'Local Docker required');
  for (const [name, route] of targets) {
    const { port } = registry.services[name];
    assert(Number.isInteger(port) && port > 0 && port <= 65535);
    assert(/^\/[A-Za-z0-9\/_-]*$/.test(route) && !route.startsWith('//'));
  }
  const ca = localCertificate();
  assert(ca, 'Local IAM TLS required');
  const report = { scope: 'read-only loopback readiness; not business traffic or production capacity',
    startedAt: new Date().toISOString(), os: os.platform(), cpu: os.cpus()[0].model, cpuCount: os.cpus().length,
    memoryMiB: mib(os.totalmem()), gapMs: 200, retries: 0, preflight: readiness(), before: snapshot(), stages: [] };
  for (const n of [1, 4, 8]) {
    const result = await stage(n, ca);
    report.stages.push(result);
    if (result.errors) { process.exitCode = 1; break; }
  }
  report.after = snapshot();
  try { report.postflight = readiness(); } catch { report.postflight = 'failed'; process.exitCode = 1; }
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
