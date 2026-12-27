import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const ports = JSON.parse(readFileSync(new URL('../../config/local-ports.json', import.meta.url)));
const address = key => ports.host + ':' + ports.services[key].port;
const protectedSecrets = new Map([
  ['WORKFLOW_LOCAL_AUDIT_CLIENT_SECRET', 'workflow-service'],
  ['IAM_SERVICE_CLIENT_LOCAL_AUDIT_SECRET_DIGEST', 'iam-service'],
  ['ADMIN_OPS_SUPPORT_MEDIA_CLIENT_SECRET', 'admin-ops-service'],
  ['IAM_SERVICE_CLIENT_LOCAL_SUPPORT_SECRET_DIGEST', 'iam-service'],
  ['LEARNER_CONSENT_RECHECK_CLIENT_SECRET', 'learner-service'],
  ['IAM_SERVICE_CLIENT_LEARNER_SECRET_DIGEST', 'iam-service'],
  ['IAM_SERVICE_CLIENT_ASSESSMENT_SECRET_DIGEST', 'iam-service'],
  ['ASSESSMENT_PLACEMENT_SCORE_CLIENT_SECRET', 'assessment-service'],
  ['ASSESSMENT_PLACEMENT_SCORE_SERVICE_TOKEN', 'assessment-service'],
  ['IAM_PLATFORM_ADMIN_IDENTIFIER', 'iam-service'],
]);

export function isolateServiceSecrets(environment, owner) {
  for (const key of Object.keys(environment)) {
    const allowed = protectedSecrets.get(key.toUpperCase());
    if (allowed && allowed !== owner) delete environment[key];
  }
}

// A new secret for each pair and each local run. Only the matching owner sees the
// plaintext, and only IAM receives its digest. No credentials cross runner invocations.
const clients = [
  ['workflow-service', 'WORKFLOW_LOCAL_AUDIT', 'IAM_SERVICE_CLIENT_LOCAL_AUDIT_SECRET_DIGEST'],
  ['admin-ops-service', 'ADMIN_OPS_SUPPORT_MEDIA', 'IAM_SERVICE_CLIENT_LOCAL_SUPPORT_SECRET_DIGEST'],
  ['learner-service', 'LEARNER_CONSENT_RECHECK', 'IAM_SERVICE_CLIENT_LEARNER_SECRET_DIGEST'],
  ['assessment-service', 'ASSESSMENT_PLACEMENT_SCORE', 'IAM_SERVICE_CLIENT_ASSESSMENT_SECRET_DIGEST'],
];

export function localClientEnvironment(selected, environment, iamBase) {
  const env = Object.fromEntries(Object.entries(environment).map(([k,v]) => [k.toUpperCase(),v]));
  const result = new Map(selected.map(({ id }) => [id, {}]));
  if (!result.has('iam-service') || ports.host !== '127.0.0.1' ||
      !['http://','https://'].some(scheme => iamBase === scheme + address('iam-service'))) return result;
  for (const [owner, prefix, digestKey] of clients) {
    if (!result.has(owner)) continue;
    if (owner === 'workflow-service') {
      const auditBase = 'http://' + address('audit-service');
      const adminBase = 'http://' + address('admin-ops-service');
      if (env.LOCAL_OPERATIONS_ENABLED !== 'true' || !result.has('admin-ops-service') || !result.has('audit-service')
          || iamBase !== 'https://' + address('iam-service')
          || (env.WORKFLOW_LOCAL_AUDIT_BASE_URL && env.WORKFLOW_LOCAL_AUDIT_BASE_URL !== auditBase)
          || (env.WORKFLOW_LOCAL_ADMIN_BASE_URL && env.WORKFLOW_LOCAL_ADMIN_BASE_URL !== adminBase)) continue;
      result.get(owner).WORKFLOW_LOCAL_AUDIT_BASE_URL = auditBase;
      result.get(owner).WORKFLOW_LOCAL_ADMIN_BASE_URL = adminBase;
    }
    if (owner === 'admin-ops-service') {
      const mediaBase = 'http://' + address('media-service');
      if (env.LOCAL_SUPPORT_FILES_ENABLED !== 'true' || !result.has('media-service')
          || iamBase !== 'https://' + address('iam-service')
          || (env.ADMIN_OPS_SUPPORT_MEDIA_BASE_URL && env.ADMIN_OPS_SUPPORT_MEDIA_BASE_URL !== mediaBase)) continue;
      result.get(owner).ADMIN_OPS_SUPPORT_MEDIA_BASE_URL = mediaBase;
    }
    if (owner === 'assessment-service' && (env.ASSESSMENT_PLACEMENT_SCORE_SERVICE_TOKEN ||
        (env.ASSESSMENT_PLACEMENT_SCORE_CONTENT_BASE_URL &&
          env.ASSESSMENT_PLACEMENT_SCORE_CONTENT_BASE_URL !== 'http://' + address('content-service')))) continue;
    const key = prefix + '_CLIENT_SECRET';
    const provided = env[key];
    if (env[digestKey] && !provided) continue; // External configuration stays fail-closed.
    if (env[prefix + '_IAM_BASE_URL'] && env[prefix + '_IAM_BASE_URL'] !== iamBase) continue;
    if (env[prefix + '_CLIENT_ID'] && env[prefix + '_CLIENT_ID'] !== owner) continue;
    const secret = provided || randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(secret).digest('hex');
    if (env[digestKey] && env[digestKey] !== digest) throw new Error('Mismatched IAM configuration for ' + owner);
    result.get('iam-service')[digestKey] = digest;
    Object.assign(result.get(owner), { [key]: secret, [prefix + '_IAM_BASE_URL']: iamBase });
  }
  return result;
}
