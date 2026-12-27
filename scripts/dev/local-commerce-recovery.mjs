// L31 / L32. Test-only operators and synthetic receipts. No production routes, topics,
// database or configurable broker destinations can be used by this isolated exercise.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { run } from './windows/local.mjs';

const read = file => JSON.parse(fs.readFileSync(new URL('../../' + file, import.meta.url)));
const policy = read('config/p1r-m1-017-audit-export.v1.json');
const runtime = read('config/b26-event-runtime.json');
const catalog = read('packages/contracts/events/v1/catalog.json');
const event = catalog.events.find(row => row.eventName === 'commerce.payment.verified.v2');
const route = runtime.eventRouting.find(row => row.eventName === event.eventName);
const { retry, dlq } = runtime.consumerReliability;
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const timestamp = () => new Date().toISOString();

// Test identities are process-local capabilities. A supplied string or copied object grants nothing.
const maker = Object.freeze({ role: 'requester' });
const approver = Object.freeze({ role: 'approver' });
const operator = Object.freeze({ role: 'operator' });

class Trial {
  #audit = [];
  #grants = new Map();
  #requests = new Map();

  #log(actor, action, ref, allowed, now) {
    const record = { auditId: randomUUID(), actorSubjectHash: hash(actor.role), tenantHash: hash('local-fixture'),
      action, resourceRef: ref, decision: allowed ? 'ALLOW' : 'DENY', occurredAt: new Date(now).toISOString(),
      previousHash: this.#audit.at(-1)?.recordHash ?? '0'.repeat(64), redacted: true, appendOnly: true };
    const row = Object.freeze({ ...record, recordHash: hash(record) });
    assert(Object.keys(row).every(key => policy.audit.allowedFields.includes(key)));
    this.#audit.push(row);
    if (!allowed) throw new Error('Denied ' + action);
  }

  request(actor, action, record, now) {
    const id = randomUUID();
    this.#log(actor, action + '.request', id, actor === maker && ['export', 'replay'].includes(action), now);
    this.#requests.set(id, { action, digest: hash(record), status: 'REQUESTED' });
    return id;
  }

  approve(actor, id, now) {
    const row = this.#requests.get(id);
    this.#log(actor, 'approve', id, actor === approver && row?.status === 'REQUESTED', now);
    row.status = 'APPROVED';
  }

  execute(actor, id, action, record, now) {
    const row = this.#requests.get(id);
    this.#log(actor, action + '.execute', id, actor === operator && row?.status === 'APPROVED'
      && row.action === action && row.digest === hash(record), now);
    row.status = 'EXECUTED';
    if (action === 'replay') return record;
    const grant = randomUUID();
    this.#grants.set(grant, { expiresAt: now + 60_000, data: Buffer.from(JSON.stringify(this.#audit)) });
    return grant;
  }

  purge(now) {
    for (const [id, item] of this.#grants) {
      if (now >= item.expiresAt) {
        item.data.fill(0);
        this.#grants.delete(id);
        this.#log(operator, 'expired', hash(id), true, now);
      }
    }
    return this.#grants.size;
  }

  download(actor, id, now) {
    this.purge(now);
    this.#log(actor, 'download', hash(id), actor === maker && this.#grants.has(id), now);
    const bytes = this.#grants.get(id).data;
    this.#grants.delete(id);
    const result = JSON.parse(bytes.toString('utf8'));
    bytes.fill(0);
    return result;
  }

  verify(rows = this.#audit) {
    for (const [index, { recordHash, ...row }] of rows.entries()) {
      assert.equal(row.previousHash, rows[index - 1]?.recordHash ?? '0'.repeat(64));
      assert.equal(recordHash, hash(row));
      assert(!Object.keys(row).some(key => policy.audit.forbiddenFields.includes(key)));
    }
    return rows.length;
  }
}

export function auditDrill() {
  const now = Date.now();
  const trial = new Trial();
  function exportCopy() {
    const criterion = { category: 'synthetic-risk' };
    const id = trial.request(maker, 'export', criterion, now);
    assert.throws(() => trial.approve(maker, id, now), /Denied/);
    assert.throws(() => trial.execute(operator, id, 'export', criterion, now), /Denied/);
    trial.approve(approver, id, now);
    assert.throws(() => trial.execute(approver, id, 'export', criterion, now), /Denied/);
    assert.throws(() => trial.execute(operator, id, 'export', {}, now), /Denied/);
    const grant = trial.execute(operator, id, 'export', criterion, now);
    assert.throws(() => trial.execute(operator, id, 'export', criterion, now), /Denied/);
    return grant;
  }
  const grant = exportCopy();
  assert.throws(() => trial.download({ ...maker }, grant, now), /Denied/);
  const rows = trial.download(maker, grant, now);
  const exported = trial.verify(rows);
  assert.throws(() => trial.download(maker, grant, now), /Denied/);
  const expired = exportCopy();
  assert.equal(trial.purge(now + 60_000), 0);
  assert.throws(() => trial.download(maker, expired, now + 60_000), /Denied/);
  return { scope: 'in-memory synthetic audit', exported, entries: trial.verify(), copiesRemaining: 0 };
}

function envelope(amountMinor) {
  const aggregateId = 'attempt-' + randomUUID();
  const occurredAt = timestamp();
  const message = { eventId: randomUUID(), eventName: event.eventName, schema: event.schema,
    version: event.version, occurredAt, aggregateType: event.aggregateType, aggregateId, actorId: 'fixture',
    traceId: randomBytes(16).toString('hex'), requestId: 'req-' + randomUUID(), schemaVersion: event.schema,
    dedupeKey: 'local-' + aggregateId, payload: { paymentAttemptId: aggregateId, orderId: randomUUID(),
      callbackReceiptRef: 'callback-receipt:' + randomUUID(), provider: 'SANDBOX_HMAC', environment: 'SANDBOX',
      amountMinor, currency: 'CNY', verificationRef: 'verification-ref:' + randomUUID(), verifiedAt: occurredAt,
      state: 'VERIFIED' } };
  assert(runtime.eventEnvelope.required.every(field => Object.hasOwn(message, field)));
  return message;
}

export function replayDrill(broker) {
  const sample = JSON.parse(run(process.execPath, ['scripts/dev/local-commerce.mjs']));
  assert(sample.provider === 'SANDBOX' && sample.reconciliation === 'MATCH' && sample.refundRevoked);
  const trial = new Trial();
  const fact = envelope(sample.paidMinor);
  const consumerGroup = route.consumerGroups.find(name => name.includes('workflow'));
  const receipts = new Map();
  let failed = 0;
  let duplicates = 0;
  let compensations = 0;

  function consume(message, injectFailure = false) {
    assert.deepEqual(message, fact);
    const key = consumerGroup + ':' + message.eventId;
    if (receipts.has(key)) { duplicates++; return; }
    if (injectFailure) { failed++; throw new Error('TEMPORARY_UNAVAILABLE'); }
    // One in-memory transition contains the receipt and simulated effect. No business mutation.
    receipts.set(key, { dedupeKey: message.dedupeKey, traceId: message.traceId, state: 'APPLIED' });
  }
  function compensate(message) {
    assert.equal(message.traceId, fact.traceId);
    const row = receipts.get(consumerGroup + ':' + message.eventId);
    if (row.state === 'COMPENSATED') return;
    row.state = 'COMPENSATED';
    compensations++;
  }

  broker.send(route.topic, fact.aggregateId, [fact]);
  const [original] = broker.read(route.topic, 1);
  // Compress test time. Retry count and failure envelope follow the registered event policy.
  for (let n = 0; n < retry.maxAttempts; n++) assert.throws(() => consume(original, true), /TEMPORARY_UNAVAILABLE/);
  const dead = { ...original, originalTopic: route.topic, consumerGroup, failureCode: 'TEMPORARY_UNAVAILABLE',
    attempt: failed, failedAt: timestamp(), recoveryState: 'REQUESTED' };
  broker.send(dlq.topic, fact.aggregateId, [dead]);
  const [letter] = broker.read(dlq.topic, 1);
  assert.deepEqual(letter, dead);
  assert([...dlq.requiredOriginalFields, ...dlq.requiredFailureFields].every(key => letter[key]));
  const replayed = [1, 2].map(() => {
    const now = Date.now();
    const id = trial.request(maker, 'replay', letter, now);
    assert.throws(() => trial.execute(operator, id, 'replay', letter, now), /Denied/);
    assert.throws(() => trial.approve(maker, id, now), /Denied/);
    trial.approve(approver, id, now);
    assert.throws(() => trial.execute(operator, id, 'replay', { ...letter, traceId: 'other' }, now), /Denied/);
    const approved = trial.execute(operator, id, 'replay', letter, now);
    const payload = Object.fromEntries(runtime.eventEnvelope.required.map(name => [name, approved[name]]));
    assert.deepEqual(payload, original);
    return { replayRunId: id, message: payload };
  });
  // Each approval has its own run ID; the original envelope always keeps its identity.
  broker.send(route.topic, fact.aggregateId, replayed);
  const [, ...messages] = broker.read(route.topic, 3);
  assert.deepEqual(messages, replayed);
  for (const row of messages) consume(row.message);
  for (const row of messages) compensate(row.message);
  assert.equal(receipts.size, 1);
  assert.equal(duplicates, 1);
  assert.equal(compensations, 1);
  return { failed, replayed: messages.length, effects: receipts.size, duplicates, compensations, audit: trial.verify() };
}

async function isolatedKafka() {
  if (process.env.DOCKER_HOST) throw new Error('Use the local Docker context');
  const context = run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  assert(context.startsWith('npipe:////./pipe/') || context.startsWith('unix:///'));
  const image = read('config/local-services.json').services.kafka.image;
  // Single-node, single-partition replay laboratory with no published ports and no host data mount.
  const env = { CLUSTER_ID: randomBytes(16).toString('base64url'), KAFKA_NODE_ID: '1',
    KAFKA_PROCESS_ROLES: 'broker,controller', KAFKA_CONTROLLER_QUORUM_VOTERS: '1@127.0.0.1:9093',
    KAFKA_LISTENERS: 'PLAINTEXT://127.0.0.1:9092,CONTROLLER://127.0.0.1:9093',
    KAFKA_ADVERTISED_LISTENERS: 'PLAINTEXT://127.0.0.1:9092',
    KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT',
    KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER', KAFKA_INTER_BROKER_LISTENER_NAME: 'PLAINTEXT',
    KAFKA_AUTO_CREATE_TOPICS_ENABLE: 'false', KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
    KAFKA_LOG_DIRS: '/tmp/kraft-local-test' };
  const id = run('docker', ['run', '--pull=never', '--rm', '-d', '--network', 'none', '--tmpfs',
    '/tmp/kraft-local-test:rw,nosuid,nodev,mode=1777',
    ...Object.entries(env).flatMap(([key, value]) => ['-e', key + '=' + value]), image]);
  assert(/^[a-f0-9]{64}$/.test(id));
  const kafka = (cli, args, input) => run('docker', ['exec', '-i', id,
    '/opt/kafka/bin/kafka-' + cli + '.sh', '--bootstrap-server', '127.0.0.1:9092', ...args], { input, timeout: 35_000 });
  try {
    const info = JSON.parse(run('docker', ['inspect', id]))[0];
    assert.equal(info.HostConfig.NetworkMode, 'none');
    assert.equal(Object.keys(info.HostConfig.PortBindings || {}).length, 0);
    assert(!info.Mounts.some(m => m.Type === 'bind'));
    const until = Date.now() + 90_000;
    for (;;) {
      try {
        kafka('topics', ['--list']);
        break;
      } catch {
        assert(Date.now() < until, 'Temporary Kafka readiness timeout');
        await wait(1500);
      }
    }
    for (const topic of [route.topic, dlq.topic]) {
      kafka('topics', ['--create', '--topic', topic, '--partitions', '1', '--replication-factor', '1']);
    }
    return replayDrill({
      send(topic, key, messages) {
        const input = messages.map(row => key + '\t' + JSON.stringify(row) + '\n').join('');
        kafka('console-producer', ['--topic', topic, '--property', 'parse.key=true'], input);
      },
      read(topic, count) {
        const data = kafka('console-consumer', ['--topic', topic, '--partition', '0', '--offset', 'earliest',
          '--max-messages', String(count), '--timeout-ms', '12000', '--property', 'print.key=true']);
        return data.split(/\r?\n/).map(line => {
          const [key, value] = line.split('\t');
          const row = JSON.parse(value);
          assert.equal(key, (row.message ?? row).aggregateId);
          return row;
        });
      },
    });
  } finally {
    run('docker', ['rm', '-f', id]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 2, 'No arguments or external broker addresses are accepted');
  console.log(JSON.stringify({ audit: auditDrill(), isolatedKafka: await isolatedKafka() }));
}
