// L29. The only artifact crossing test JVMs is SHA-256(ticket reference + message reference).
// No message content, actual user, binary payload, external delivery or production route.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const id = randomUUID();
const dir = path.join(fs.realpathSync(os.tmpdir()), 'phrasestar-support-' + id);
const exchange = path.join(dir, 'reply.sha256');
fs.mkdirSync(dir, { mode: 0o700 });

function test(module, suite) {
  const windows = process.platform === 'win32';
  const result = spawnSync(windows ? 'mvn.cmd' : 'mvn', ['-B', '-ntp', '-o', '-f',
    'services/' + module + '/pom.xml', '-Dtest=' + suite, 'test'],
  { cwd: root, stdio: 'inherit', windowsHide: true, shell: windows, timeout: 240_000,
    env: { ...process.env, PHRASESTAR_LOCAL_SUPPORT_RUN: id } });
  if (result.error || result.status !== 0) throw new Error(module + ' fixture run failed');
}

try {
  test('admin-ops-service', 'LocalSupportAttachmentTest,SupportTextTicketTest,SupportVerifiedContentWorkflowTest');
  assert.equal(fs.lstatSync(exchange).size, 64);
  assert.match(fs.readFileSync(exchange, 'utf8'), /^[0-9a-f]{64}$/);
  test('notification-service', 'LocalSupportReplyTest,NotificationSubscriptionTemplateTest,NotificationApplicationServiceTest');
  console.log('L29: body-free reply digest accepted by isolated notification fixture');
} finally {
  if (fs.existsSync(exchange)) fs.unlinkSync(exchange);
  fs.rmdirSync(dir);
}
