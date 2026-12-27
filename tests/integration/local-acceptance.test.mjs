import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localCertificate } from '../../scripts/dev/local-iam.mjs';
import { localClientEnvironment, isolateServiceSecrets } from '../../scripts/runtime/local-service-clients.mjs';
import { requiredDocuments } from '../../scripts/dev/local-learner.mjs';

const local = 'https://127.0.0.1:18087';
const services = ['iam-service','assessment-service','learner-service','api-gateway'].map(id => ({ id }));
const sha = value => createHash('sha256').update(value).digest('hex');

test('support media uses a paired local HTTPS identity only when explicitly enabled', () => {
  const owners = ['iam-service','admin-ops-service','media-service'].map(id => ({ id }));
  const enabled = {LOCAL_SUPPORT_FILES_ENABLED:'true'};
  for (const [selection,env,base] of [[owners,{},local],[owners.slice(0,2),enabled,local],
    [owners,enabled,'http://127.0.0.1:18087'],[owners,{...enabled,ADMIN_OPS_SUPPORT_MEDIA_BASE_URL:'https://invalid.local'},local]]) {
    assert.deepEqual(localClientEnvironment(selection,env,base).get('admin-ops-service'),{});
  }
  const result = localClientEnvironment(owners,enabled,'https://127.0.0.1:18087');
  const support = result.get('admin-ops-service');
  assert.equal(sha(support.ADMIN_OPS_SUPPORT_MEDIA_CLIENT_SECRET),result.get('iam-service').IAM_SERVICE_CLIENT_LOCAL_SUPPORT_SECRET_DIGEST);
  assert.equal(support.ADMIN_OPS_SUPPORT_MEDIA_BASE_URL,'http://127.0.0.1:18092');
  assert.deepEqual(result.get('media-service'),{});
});

test('IAM has digests only, each service receives just its own temporary local credential', () => {
  const run = () => localClientEnvironment(services, {}, local);
  const result = run();
  const iam = result.get('iam-service');
  const learner = result.get('learner-service');
  const score = result.get('assessment-service');
  assert.equal(sha(learner.LEARNER_CONSENT_RECHECK_CLIENT_SECRET), iam.IAM_SERVICE_CLIENT_LEARNER_SECRET_DIGEST);
  assert.equal(sha(score.ASSESSMENT_PLACEMENT_SCORE_CLIENT_SECRET), iam.IAM_SERVICE_CLIENT_ASSESSMENT_SECRET_DIGEST);
  assert.equal(score.ASSESSMENT_PLACEMENT_SCORE_IAM_BASE_URL, local);
  assert.notDeepEqual(learner, run().get('learner-service'));
  assert.deepEqual(result.get('api-gateway'), {});
  assert.equal(Object.keys(learner).length, 2);
  assert.equal(Object.keys(iam).length, 2);
});

test('standalone services and remote IAM settings never receive a generated credential', () => {
  assert.deepEqual(localClientEnvironment(services.slice(1), {}, local).get('learner-service'), {});
  const env = { LEARNER_CONSENT_RECHECK_IAM_BASE_URL: 'https://example.invalid' };
  assert.deepEqual(localClientEnvironment(services, env, local).get('learner-service'), {});
  assert.deepEqual(localClientEnvironment(services, {}, 'https://example.invalid').get('iam-service'), {});
  for (const settings of [{assessment_placement_score_content_base_url:'https://example.invalid'},
    {ASSESSMENT_PLACEMENT_SCORE_SERVICE_TOKEN:'synthetic'}]) {
    assert.deepEqual(localClientEnvironment(services, settings, local).get('assessment-service'), {});
  }
  const inherited = {Learner_Consent_Recheck_Client_Secret:'fixture',assessment_placement_score_service_token:'fixture',PATH:'test'};
  isolateServiceSecrets(inherited, 'content-service');
  assert.deepEqual(inherited,{PATH:'test'});
  assert.throws(() => localClientEnvironment(services, {
    IAM_SERVICE_CLIENT_LEARNER_SECRET_DIGEST: 'unexpected', LEARNER_CONSENT_RECHECK_CLIENT_SECRET: 'fixture'
  }, local), /Mismatched/);
});

test('unconfigured IAM uses HTTP only for smoke checks, incomplete local TLS fails closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phrasestar-smoke-'));
  try {
    assert.equal(localCertificate(join(dir, 'missing')), null);
    writeFileSync(join(dir, 'public.json'), '{}');
    assert.throws(() => localCertificate(dir));
  } finally { rmSync(dir, { recursive: true }); }
});

test('local acceptance will not sign missing, duplicate, altered or non-test documents', () => {
  const docs = [['TERMS','ACCOUNT_TERMS'], ['PRIVACY','PRIVACY_NOTICE'], ['ADULT_LEARNING','ADULT_LEARNING_ELIGIBILITY']]
    .map(([type,purpose]) => ({ type, purpose, documentVersion: 'local-acceptance-v1', bodyText: '本地验收样例' + type,
      documentDigest: sha('本地验收样例' + type) }));
  const read = list => requiredDocuments({ publishedConsentDocuments: list });
  assert.equal(read(docs).length, 3);
  for (const invalid of [docs.slice(1), [docs[0],docs[1],docs[1]], docs.map(d => ({ ...d, bodyText: 'altered' })),
    docs.map(d => ({ ...d, documentVersion: 'other' }))]) assert.throws(() => read(invalid));
});
