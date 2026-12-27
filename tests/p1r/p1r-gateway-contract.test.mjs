import assert from 'node:assert/strict';
import { priorStudyPolicy, STUDY_EXECUTION_SHA256 } from '../../scripts/contracts/local-study-projection.mjs';
import { priorPracticePolicy, PRACTICE_EXECUTION_SHA256 } from '../../scripts/contracts/local-practice-projection.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  FROZEN_EXECUTION_TARGET_PLAN_SHA256,
  EDITION_EXECUTION_SHA256,
  REVIEWED_INTERNAL_OPERATION_ADDITIONS,
  REVIEWED_PUBLIC_OPERATION_ADDITIONS,
  executionTargetPlanDigest,
  validateGatewayContract,
  validateGatewayContractData,
} from '../../scripts/audit/p1r-gateway-contract-check.mjs';
import {
  buildM2001OpenApiExpectedProjection,
  compareContracts,
  compareM2001OpenApiDescriptors,
  M2001_APPROVED_ADDITIVE_NODES,
  M2001_OPENAPI_EXPECTED_CHANGE_DESCRIPTORS,
  M2001_SOURCE_CONTRACT_BASELINE_REF,
  M2001_DEV_REPAIR_SOURCE_REF,
} from '../../scripts/contracts/compatibility-diff.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const extension = 'x-p1r-gateway-boundary';
const fragment = JSON.parse(fs.readFileSync(path.join(root, 'packages', 'contracts', 'fragments', 'p1r-gateway-boundary.openapi.json'), 'utf8'));
const canonical = JSON.parse(fs.readFileSync(path.join(root, 'packages', 'contracts', 'openapi', 'v1', 'openapi.json'), 'utf8'));
const m2001SourceCanonical = JSON.parse(execFileSync(
  'git',
  ['show', `${M2001_SOURCE_CONTRACT_BASELINE_REF}:packages/contracts/openapi/v1/openapi.json`],
  { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
));
const m2001Allowance = fragment[extension].executionTargetPolicy.compatibilityPromotion;
const gatewayDevRepairSource = JSON.parse(execFileSync(
  'git',
  ['show', M2001_DEV_REPAIR_SOURCE_REF + ':packages/contracts/openapi/v1/openapi.json'],
  { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
));

function fixture() {
  return {
    document: structuredClone(fragment),
    canonicalOpenApi: structuredClone(canonical),
  };
}

function rule(document, ruleId) {
  const found = document[extension].routeRules.find((candidate) => candidate.ruleId === ruleId);
  assert.ok(found, `missing fixture route rule ${ruleId}`);
  return found;
}

function executionPlan(document, ruleId) {
  const found = document[extension].routeExecutions.find((candidate) => candidate.ruleId === ruleId);
  assert.ok(found, `missing fixture execution plan ${ruleId}`);
  return found;
}

function executionProjection(document, projectionId) {
  const found = document[extension].routeExecutions
    .flatMap((plan) => plan.projections)
    .find((candidate) => candidate.projectionId === projectionId);
  assert.ok(found, `missing fixture execution projection ${projectionId}`);
  return found;
}

function m1017Operation(canonicalOpenApi, route, method) {
  const operation = canonicalOpenApi.paths?.[route]?.[method.toLowerCase()];
  assert.ok(operation, `missing canonical M1-017 operation ${method} ${route}`);
  return operation;
}

function assertMutationFails(mutate, expected, { syncProjection = true } = {}) {
  const { document, canonicalOpenApi } = fixture();
  mutate(document, canonicalOpenApi);
  if (syncProjection) canonicalOpenApi[extension] = structuredClone(document[extension]);
  const report = validateGatewayContractData({ document, canonicalOpenApi });
  assert.equal(report.result, 'FAIL', report.errors.join('\n'));
  assert(report.errors.some((error) => expected.test(error)), `missing ${expected}; got ${report.errors.join('\n')}`);
}

function m2001CompatibilityChanges(mutate) {
  const current = structuredClone(canonical);
  mutate(current);
  return compareContracts('openapi', m2001SourceCanonical, current, { allowance: m2001Allowance, gatewayDevRepairSource });
}

test('Gateway contract audit passes the dedicated fragment and exact canonical projection', () => {
  const report = validateGatewayContract({ root });
  assert.equal(report.result, 'PASS', report.errors.join('\n'));
  assert.deepEqual(report.errors, []);
  assert.equal(REVIEWED_PUBLIC_OPERATION_ADDITIONS.length, 56);
  assert.equal(new Set(REVIEWED_PUBLIC_OPERATION_ADDITIONS).size, 56);
  assert.deepEqual(REVIEWED_INTERNAL_OPERATION_ADDITIONS, [
    'getIamLearningConsentFact',
    'matchB10AssessmentAttemptBinding',
    'bindB9PublishedReading',
    'scoreB10AssessmentContentSnapshot',
    'getB10ProtectedReadingActivities',
    'getPlacementBankReview',
    'consumeAccountReauthentication',
    'eraseSubjectData',
    'exportSubjectData',
  ]);
  assert.deepEqual(report.summary, {
    routeRuleCount: 77,
    publicOperationCount: 455 + 8 + 4,
    coveredPublicOperationCount: 455 + 8 + 4,
    publicCoverageErrorCount: 0,
    executionPlanCount: 77,
    executionProjectionCount: 248 + 6 + 3,
    availableExecutionOperationCount: 282 + 8 + 4,
    unavailableExecutionOperationCount: 173,
    executionTargetPlanDigest: PRACTICE_EXECUTION_SHA256,
    internalOperationCount: 82 + 2,
    externalDeniedInternalOperationCount: 82 + 2,
    canonicalProjectionMatches: true,
  });
  assert.equal(FROZEN_EXECUTION_TARGET_PLAN_SHA256, 'ac47c98abfe336687491f4e86e864460a89b5701446e522cabcc3df25394a875');
  const study=priorPracticePolicy(fragment[extension]);
  assert.equal(executionTargetPlanDigest(priorStudyPolicy(study)), 'd984c18a56824a4791caa634bde037fd45b80a46c6c9e416c5a3dcde8e770e8b');
  assert.equal(executionTargetPlanDigest(study), 'bbdc099c2526c4824cba50fc77e04959009e7ccce68d28109327f0b23f3a7f72');
  assert.equal(report.summary.executionTargetPlanDigest, 'a1f3ceb1904159a0f03b7c50675d834cc8c6408b8708484268f91a47f4c6cb03');
});

test('Gateway execution targets cannot drift to a different upstream owner or controller path', () => {
  assertMutationFails((document) => {
    executionProjection(document, 'commerce-domain.skus').upstreamOwner = 'content-service';
  }, /execution projection upstream owner drifted/);
  assertMutationFails((document) => {
    executionProjection(document, 'commerce-domain.skus').targetPathTemplate = '/internal/v1/commerce/not-a-controller-route';
  }, /execution target is not declared by the evidenced controller/);
  assertMutationFails((document) => {
    executionProjection(document, 'commerce-domain.skus').targetPathTemplate = '/internal/v1/commerce/readiness';
  }, /execution target plan digest drifted/);
});

test('M2-001 health identity remains Gateway-owned in the scoped dev repair projection', () => {
  assert.equal(m2001Allowance.scope, 'OPENAPI_GATEWAY_ROOT_AND_HEALTH_IDENTITY_ONLY');
  assert.equal(canonical.paths['/api/v1/health'].get.operationId, 'getHealth');
  assert.equal(canonical.paths['/api/v1/health'].get.summary, '读取 API Gateway 健康状态');
  assert.equal(canonical.components.schemas.HealthData.properties.service.const, 'api-gateway');
  const projection = buildM2001OpenApiExpectedProjection(m2001SourceCanonical, canonical, m2001Allowance, gatewayDevRepairSource);
  assert.deepEqual(projection, canonical);
  assert.deepEqual(
    compareM2001OpenApiDescriptors(m2001SourceCanonical, canonical).map((change) => [change.location, change.reason]),
    [...M2001_OPENAPI_EXPECTED_CHANGE_DESCRIPTORS],
  );
});

test('M2-001 approved additive nodes are exactly the reviewed post-baseline additions', () => {
  assert.deepEqual(
    M2001_APPROVED_ADDITIVE_NODES.map((entry) => [entry.segments.join('/'), entry.append ?? null, entry.reason]),
    [
      ['x-b8-authentication/accessToken/eligibilityClaims', null, 'P1-LIVE-001 access-token eligibility claims documented'],
      ['x-b8-authentication/accessToken/authorizationClaims', ['adult_gate', 'consent_state'], 'P1-LIVE-001 eligibility claims listed in the claim inventory'],
      ['x-b8-authentication/accessToken/identityClaims', null, 'P1-LIVE-006 access-token identity claims documented'],
      ['x-b8-authentication/accessToken/authorizationClaims', ['phase', 'account_status'], 'P1-LIVE-006 identity claims listed in the claim inventory'],
      ['paths//api/v1/grammar/points/get/x-owner', null, 'B3 grammar points read owner-bound to content-service'],
      ['paths//api/v1/grammar/points/get/x-permission', null, 'B3 grammar points read permission-bound to content.read'],
      ['paths//api/v1/grammar/points/get/security', null, 'B3 grammar points read operation declares verified bearer authentication'],
      ['paths//api/v1/grammar/points/get/x-contract', null, 'B3 grammar points read publishes its contract-first owner and closed legacy eligibility state'],
      ['paths//api/v1/grammar/points/get/x-authorization', null, 'B3 grammar points read declares its fail-closed content-service PEP facts'],
      ['paths//api/v1/assessment/placement/sessions/{sessionId}/retest', null, 'R1-024 public placement retest opens a new session and keeps the completed report'],
      ['components/headers/B8RefreshCookie/x-cookie/partitioned', null, 'IT-2 cross-scheme refresh cookie is CHIPS Partitioned on set'],
      ['components/headers/B8RefreshCookieClear/x-cookie/partitioned', null, 'IT-2 cross-scheme refresh cookie is CHIPS Partitioned on clear'],
      ['components/schemas/B10EnsurePlanResult/properties/explanation', null, 'IT-3 ensure result carries the server-owned one-sentence explanation'],
      ['components/schemas/B10LearningPlan/properties/emptyReason', null, 'IT-3 today queue names why it is empty or ready'],
      ['components/schemas/B10LearningPlan/properties/explanation', null, 'IT-3 plan projection can carry the snapshot explanation'],
      ['components/schemas/B10LearningPlan/properties/firstLearning', null, 'IT-3 first-learning guidance is completion state, not account age'],
      ['components/schemas/B10PlanReplanRequest', null, 'IT-3 confirmed replan request keeps completed history'],
      ['components/schemas/B10PlanReplanResult', null, 'IT-3 replan result reports rescheduled and preserved counts'],
      ['paths//api/v1/learning/plans:replan', null, 'IT-3 public replan route versions unstarted tasks'],
    ],
  );
});

test('M2-001 health identity and promotion metadata fail closed on mutation', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/api/v1/health'].get.summary = '读取 Core API 健康状态';
  }, /Gateway health operation must retain getHealth with the canonical API Gateway summary/);
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.components.schemas.HealthData.properties.service.const = 'core-api';
  }, /HealthData\.service must remain the exact api-gateway identity/);
  assertMutationFails((document) => {
    document[extension].healthContractPromotion.allowedCanonicalChanges.push('paths./api/v1/health.get.responses');
  }, /Gateway health contract promotion must remain the exact M2-001 two-node identity correction/);
});

test('M2-001 compatibility promotion rejects every third-node health or wire-shape change', () => {
  const mutations = [
    (document) => { document.paths['/api/v1/health'].get.operationId = 'getCoreHealth'; },
    (document) => { document.paths['/api/v1/health'].get.responses['200'].description = 'mutated health response'; },
    (document) => { document.components.schemas.HealthData.properties.injected = { type: 'string' }; },
    (document) => { document.paths['/api/v1/health/details'] = structuredClone(document.paths['/api/v1/health']); },
  ];
  for (const mutate of mutations) {
    const changes = m2001CompatibilityChanges(mutate);
    assert.ok(changes.length > 0, 'unapproved third-node health or wire-shape mutation unexpectedly passed');
  }
});

test('Gateway execution plan digest binds the reviewed finite target table', () => {
  const policy = fragment[extension];
  assert.equal(executionTargetPlanDigest(policy), PRACTICE_EXECUTION_SHA256);
  const prior=priorPracticePolicy(policy);
  assert.equal(executionTargetPlanDigest(prior), STUDY_EXECUTION_SHA256);
  const original = priorStudyPolicy(prior);
  assert.equal(executionTargetPlanDigest(original), EDITION_EXECUTION_SHA256);
  const mailbox = original.routeExecutions.find(p=>p.ruleId==='iam-domain').projections.shift();
  assert.equal(mailbox.projectionId,'iam-domain.local-mailbox');
  assert.deepEqual(mailbox.methods,['GET','POST']);
  const authoring = original.routeExecutions.find(p=>p.ruleId==='admin-content').projections.shift();
  assert.equal(authoring.projectionId,'admin-content.local-outline');
  assert.deepEqual(authoring.methods,['GET','POST']);
  const shelf = original.routeExecutions.find(p=>p.ruleId==='content-domain').projections.shift();
  assert.equal(shelf.projectionId,'content-domain.local-outline');
  assert.deepEqual(shelf.methods,['GET']);
  const [extra, explanations] = original.routeExecutions.find(p => p.ruleId === 'admin-content').projections.splice(2, 2);
  assert.equal(extra.projectionId, 'admin-content.placement-editions');
  assert.equal(explanations.projectionId, 'admin-content.curriculum-explanations');
  for (const [rule, id] of [['learning-domain','learning-domain.study-time'],['assessment-domain','assessment-domain.local-skills'],
    ['games-domain','games-domain.local-rounds'],['games-domain','games-domain.local-growth'],
    ['commerce-domain','commerce-domain.local-sandbox'],['learning-domain','learning-domain.daily-archives'],
    ['social-domain','social-domain.local-study-room'],['support-domain','support-domain.local-ticket-files'],
    ['admin-domain','admin-domain.local-ticket-files'],['notifications-domain','notifications-domain.local-review-consent'],
    ['admin-domain','admin-domain.local-lab'],['admin-recovery','admin-recovery.local-lab']]) {
    const rows = original.routeExecutions.find(p => p.ruleId === rule).projections;
    const index = rows.findIndex(p => p.projectionId === id);
    assert.ok(index >= 0);
    assert.deepEqual(rows.splice(index,1)[0].methods, id === 'admin-domain.local-ticket-files' ? ['GET'] :
      id === 'notifications-domain.local-review-consent' ? ['GET','PUT'] : ['GET','POST']);
  }
  const deskIndex = original.routeExecutions.findIndex(p=>p.ruleId==='admin-local-commerce');
  assert.ok(deskIndex>=0);
  assert.equal(original.routeExecutions.splice(deskIndex,1)[0].projections[0].projectionId,'admin-local-commerce.workspace');
  const reminderIndex = original.routeExecutions.findIndex(p=>p.ruleId==='local-notification-refresh');
  assert.ok(reminderIndex>=0);
  assert.deepEqual(original.routeExecutions.splice(reminderIndex,1)[0].projections[0].methods,['POST']);
  assert.equal(executionTargetPlanDigest(original), FROZEN_EXECUTION_TARGET_PLAN_SHA256);
  assert.equal(FROZEN_EXECUTION_TARGET_PLAN_SHA256.length, 64);
});

test('Gateway execution targets cannot broaden a rule into a wildcard public proxy', () => {
  assertMutationFails((document) => {
    executionProjection(document, 'learning-domain.plan-current').publicPathTemplate = '/api/v1/learning/*';
  }, /execution projection must name one canonical exact public path/);
});

test('Gateway executable rules cannot lose their finite targets', () => {
  assertMutationFails((document) => {
    executionPlan(document, 'learning-domain').projections = [];
  }, /executable rule must retain only exact targets/);
});

test('Gateway execution plan shape cannot bypass validation', () => {
  assertMutationFails((document) => {
    document[extension].routeExecutions = {};
  }, /route execution plan count must be 75/);
});

test('Gateway unavailable rules cannot be promoted to an upstream projection', () => {
  assertMutationFails((document) => {
    executionPlan(document, 'grammar-domain').projections = [
      structuredClone(executionProjection(document, 'assessment-domain.placement-start')),
    ];
  }, /unavailable execution rule is not frozen/);
});

test('D2 policy cannot claim the M2 runtime is complete', () => {
  assertMutationFails((document) => {
    document[extension].d2Boundary.runtimeCompletionClaimed = true;
  }, /must not claim runtime completion/);
});

test('canonical projection cannot diverge from the dedicated Gateway source', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi[extension].schemaVersion = 'drifted';
  }, /canonical Gateway policy projection must exactly equal/, { syncProjection: false });
});

test('every current public operation must retain one owner rule', () => {
  assertMutationFails((document) => {
    rule(document, 'content-domain').match.methods = ['POST'];
  }, /public route has no owner rule/);
});

test('content publish task reads cannot fall through to the broad admin owner', () => {
  assertMutationFails((document) => {
    rule(document, 'admin-content-publish-tasks').upstreamOwner = 'admin-ops-service';
  }, /content publish task reads must remain.*owned by content-service/);
});

test('equal-priority Gateway route matches fail closed', () => {
  assertMutationFails((document) => {
    const duplicate = structuredClone(rule(document, 'content-domain'));
    duplicate.ruleId = 'content-domain-conflict';
    document[extension].routeRules.push(duplicate);
  }, /equal-priority owner conflict/);
});

test('route rules cannot nominate an unknown upstream owner', () => {
  assertMutationFails((document) => {
    rule(document, 'learning-domain').upstreamOwner = 'rogue-service';
  }, /unknown upstream owner/);
});

test('public writes cannot become a core-api route or target an internal-only class', () => {
  assertMutationFails((document) => {
    const content = rule(document, 'content-domain');
    content.upstreamOwner = 'core-api';
    content.internalTargetClass = 'INTERNAL_ONLY';
  }, /not public-route eligible|core-api write route is forbidden|cannot target an internal-only/);
});

test('all internal operations remain externally denied and require network isolation', () => {
  assertMutationFails((document) => {
    document[extension].internalOperationPolicy.externalExposure = 'ALLOW';
    document[extension].internalOperationPolicy.applicationDenyIsSufficient = true;
  }, /all internal operations must deny public exposure|require network isolation/);
});

test('M1-015 entitlement operations remain internal-only and cannot be exposed publicly', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    const revoke = canonicalOpenApi.paths['/internal/v1/commerce/entitlements/{entitlementId}/revoke'];
    canonicalOpenApi.paths['/api/v1/commerce/entitlements/{entitlementId}/revoke'] = structuredClone(revoke);
  }, /public operation baseline drift|must not be exposed under the public prefix/);
});

test('M1-015 entitlement operations cannot weaken workload-only authorization', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/internal/v1/commerce/entitlements/{entitlementId}/snapshot'].post.security = [{ bearerAuth: [] }];
  }, /must use B8WorkloadIdentity/);
});

test('M1-016 notification retry and recovery operations remain exact workload-only internal projections', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/internal/v1/notifications/retry'].post.security = [{ bearerAuth: [] }];
  }, /M1-016 internal operation must use B8WorkloadIdentity/);
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/internal/v1/notifications/recovery'].post['x-authorization'].allowedActors = ['CLIENT'];
  }, /M1-016 internal operation authorization is invalid/);
});

test('M1-016 notification operations cannot be exposed under the public prefix', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/api/v1/notifications/retry'] = structuredClone(canonicalOpenApi.paths['/internal/v1/notifications/retry']);
  }, /public operation baseline drift|must not be exposed under the public prefix/);
});

test('M1-017 has exactly eight public and nine internal operations with exact owner, security and authorization', () => {
  const report = validateGatewayContract({ root });
  assert.equal(report.result, 'PASS', report.errors.join('\n'));
  assert.equal(report.summary.publicOperationCount, 421 + 34 + 8 + 4);
  assert.equal(report.summary.routeRuleCount, 75 + 2);
  assert.equal(report.summary.executionPlanCount, 75 + 2);
  assert.equal(report.summary.executionProjectionCount, 229 + 19 + 6 + 3);
  assert.equal(report.summary.availableExecutionOperationCount, 248 + 34 + 8 + 4);
  assert.equal(report.summary.unavailableExecutionOperationCount, 173);
  assert.equal(report.summary.internalOperationCount, 75 + 7 + 2);
  assert.equal(report.summary.executionTargetPlanDigest, PRACTICE_EXECUTION_SHA256);
});

test('M1-017 public operations cannot weaken owner or authorization', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    m1017Operation(canonicalOpenApi, '/api/v1/analytics/telemetry', 'POST')['x-owner'] = 'rogue-service';
  }, /M1-017 public operation is missing or has an invalid identity\/owner/);
  assertMutationFails((document, canonicalOpenApi) => {
    m1017Operation(canonicalOpenApi, '/api/v1/privacy/exports', 'POST')['x-authorization'].defaultDecision = 'ALLOW';
  }, /M1-017 public operation authorization is invalid or not fail-closed/);
  assertMutationFails((document, canonicalOpenApi) => {
    m1017Operation(canonicalOpenApi, '/api/v1/analytics/telemetry', 'POST').security = [{ B8ServiceIdentity: [] }];
  }, /M1-017 public operation security is invalid/);
});

test('M1-017 internal operations require exact workload security and fail-closed authorization', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    m1017Operation(canonicalOpenApi, '/internal/v1/privacy/exports/{exportId}/recovery', 'POST').security = [{ bearerAuth: [] }];
  }, /M1-017 internal operation security is invalid/);
  assertMutationFails((document, canonicalOpenApi) => {
    m1017Operation(canonicalOpenApi, '/internal/v1/audit/exports', 'POST')['x-owner'] = 'admin-ops-service';
  }, /M1-017 internal operation is missing or has an invalid identity\/owner/);
  assertMutationFails((document, canonicalOpenApi) => {
    m1017Operation(canonicalOpenApi, '/internal/v1/iam/account-deletions/{deletionRequestId}/execute', 'POST')['x-authorization'].defaultDecision = 'ALLOW';
  }, /M1-017 internal operation authorization is invalid or not fail-closed/);
});

test('M1-017 internal operations cannot be exposed under the public prefix', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/api/v1/audit/exports'] = structuredClone(canonicalOpenApi.paths['/internal/v1/audit/exports']);
  }, /public operation baseline drift|M1-017 public operation set|M1-017 internal operation must not be exposed/);
  assertMutationFails((document, canonicalOpenApi) => {
    const leaked = structuredClone(canonicalOpenApi.paths['/internal/v1/privacy/exports/{exportId}/recovery']);
    leaked.post.operationId = 'legacyPrivacyRecoveryAlias';
    leaked.post['x-contract'].task = 'LEGACY';
    canonicalOpenApi.paths['/api/v1/privacy/exports/{exportId}/recovery'] = leaked;
  }, /M1-017 internal operation route must not be exposed publicly/);
});

test('one extra public operationId fails the reviewed 421 plus thirty-two local operations lock', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    const extra = structuredClone(canonicalOpenApi.paths['/api/v1/learning/plans/current']);
    extra.get.operationId = 'extraPublicOperation';
    canonicalOpenApi.paths['/api/v1/learning/plans/current-extra'] = extra;
  }, /public operation baseline drift: expected 467, got 468/);
});

test('internal inventory cannot replace a reviewed operation id', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/internal/v1/iam/principals/{principalId}/learning-consent'].get.operationId = 'replacedIamLearningConsentFact';
  }, /internal reviewed operation inventory drifted: getIamLearningConsentFact/);
});

test('omitted account-deletion execution targets stay fail-closed', () => {
  assertMutationFails((document) => {
    executionPlan(document, 'iam-account-deletions').projections = [];
  }, /Gateway executable rule must retain only exact targets and an unavailable default: iam-account-deletions/);
});

test('restoring the old account-deletion unavailable reason fails', () => {
  assertMutationFails((document) => {
    executionPlan(document, 'iam-account-deletions').defaultReason = 'iam_owner_controller_mapping_not_present';
  }, /Gateway executable rule must retain only exact targets and an unavailable default: iam-account-deletions/);
});

test('account deletion and data export are reachable only through their exact public routes', () => {
  const read = (...parts) => fs.readFileSync(path.join(root, 'services', ...parts), 'utf8');
  const deletion = read('iam-service', 'src', 'main', 'java', 'com', 'englishflow', 'iam', 'web', 'IamAccountDeletionController.java');
  assert.match(deletion, /@PostMapping\("\/api\/v1\/iam\/account-deletions"\)/);
  // The password check decides, and nobody can ask IAM to skip the seven days.
  assert.match(deletion, /body\.reauthenticationRef\(\)/);
  assert.doesNotMatch(deletion, /\/execute"|\/recovery"/);
  const exports = executionPlan(fragment, 'privacy-exports');
  assert.deepEqual(exports.projections.map((projection) => projection.projectionId), [
    'privacy-exports.create', 'privacy-exports.current', 'privacy-exports.download',
    'privacy-exports.file', 'privacy-exports.receipt', 'privacy-exports.status',
  ]);
  const plan = executionPlan(fragment, 'iam-account-deletions');
  assert.equal(plan.defaultStatus, 'UNAVAILABLE');
  assert.equal(plan.defaultReason, 'no_exact_canonical_execution_target');
  assert.deepEqual(plan.projections.map((projection) => projection.projectionId).sort(), [
    'iam-account-deletions.deletion-cancel',
    'iam-account-deletions.deletion-current',
    'iam-account-deletions.deletion-request',
    'iam-account-deletions.deletion-status',
  ]);
  assert.equal(plan.projections.find((projection) => projection.projectionId === 'iam-account-deletions.deletion-request').publicPathTemplate, '/api/v1/iam/account-deletions');
  assert.deepEqual(plan.projections.find((projection) => projection.projectionId === 'iam-account-deletions.deletion-request').methods, ['POST']);
});

test('canonical operations outside the governed API prefixes fail closed', () => {
  assertMutationFails((document, canonicalOpenApi) => {
    canonicalOpenApi.paths['/v1/audit/exports'] = structuredClone(canonicalOpenApi.paths['/internal/v1/audit/exports']);
  }, /canonical operation uses an ungoverned API prefix/);
});

test('M1-017 Gateway route rules remain exact for telemetry, IAM deletion and privacy export paths', () => {
  assertMutationFails((document) => {
    rule(document, 'analytics-telemetry').match.type = 'PREFIX';
  }, /M1-017 Gateway route rule is missing or not exact/);
  assertMutationFails((document) => {
    rule(document, 'privacy-exports').match.methods = ['POST'];
  }, /M1-017 Gateway route rule is missing or not exact|public route has no owner rule/);
});

test('credentialed browser origins cannot use a wildcard', () => {
  assertMutationFails((document) => {
    document[extension].originProfiles.LEARNER_WEB.wildcardAllowed = true;
  }, /LEARNER_WEB must be a credentialed exact-origin profile/);
});

test('Web Cookie CSRF requires an exact Origin and canonical 403 failure', () => {
  assertMutationFails((document) => {
    document[extension].csrf.origin.required = false;
    document[extension].csrf.failureStatus = 401;
  }, /CSRF must require an exact allowed Origin|CSRF failures must deny with canonical 403/);
});

test('native secure storage cannot re-enable Cookie transport', () => {
  assertMutationFails((document) => {
    document[extension].nativeTransport.cookieRequestAllowed = true;
    document[extension].originProfiles.NATIVE.setCookieAllowed = true;
  }, /native transport must not use cookies|NATIVE origin profile must not use browser cookies/);
});

test('JWT precheck cannot trust client authority or change RS256', () => {
  assertMutationFails((document) => {
    document[extension].jwtPrecheck.algorithm = 'ES256';
    document[extension].jwtPrecheck.clientAuthorityHeadersTrusted = true;
  }, /JWT precheck must require IAM RS256|JWT precheck must fail closed/);
});

test('every route class requires a fail-closed 429 and Retry-After rate policy', () => {
  assertMutationFails((document) => {
    document[extension].rateLimitPolicies.AUTH_LOGIN.retryAfterRequired = false;
    document[extension].rateLimitPolicies.AUTH_LOGIN.backendFailure = 'FAIL_OPEN';
  }, /Retry-After 429 and fail-closed 503 for AUTH_LOGIN/);
});

test('correlation and idempotency cannot weaken canonical request safety', () => {
  assertMutationFails((document) => {
    document[extension].correlation.requestId.sanitizeAndBound = false;
    document[extension].idempotency.persistentWritesRequired = false;
  }, /requestId must be bounded|idempotency policy must preserve canonical write semantics/);
});

test('canonical error envelope, audit redaction, direct-connect denial and M2 gaps remain mandatory', () => {
  assertMutationFails((document) => {
    document[extension].errors['403'] = '#/components/responses/ApiUnauthorized';
    document[extension].audit.redactedFields = [];
    document[extension].directConnect.publicDomainServicePorts = true;
    document[extension].m2RuntimeGaps.pop();
  }, /Gateway error 403|audit allow-list\/redaction is incomplete|direct-connect policy must deny|runtime gaps are incomplete/);
});

test('M2 runtime Evidence responsibility preserves the dependency edge and downstream owners', () => {
  assert.deepEqual(
    fragment[extension].runtimeEvidenceResponsibility.m2003DependsOn,
    ['P1R-M2-001', 'P1R-M2-002'],
  );
  assert.ok(fragment[extension].m2RuntimeGaps.every((gap) => gap.status === 'OPEN'));
  assertMutationFails((document) => {
    document[extension].audit.durableEvidenceTask = 'P1R-M2-001';
  }, /Gateway audit responsibility must keep envelope in M2-001, durable evidence in M2-006/);
  assertMutationFails((document) => {
    document[extension].directConnect.networkPolicyImplementationTask = 'P1R-M2-001';
  }, /Gateway direct-connect responsibility must keep application deny in M2-001, NetworkPolicy evidence in M2-008/);
  assertMutationFails((document) => {
    document[extension].runtimeEvidenceResponsibility.m2003DependsOn.pop();
  }, /Gateway runtime Evidence responsibility must preserve the dated addendum, M2-003 dependency and unchanged final standard/);
});

test('each M2 runtime GAP has exact implementation, Evidence and final-gate owners', () => {
  assertMutationFails((document) => {
    document[extension].m2RuntimeGaps.find((gap) => gap.id === 'M2-GW-AUDIT').implementationOwnerTask = 'P1R-M2-001';
  }, /M2 Gateway runtime gap responsibility drifted: M2-GW-AUDIT/);
  assertMutationFails((document) => {
    document[extension].m2RuntimeGaps.find((gap) => gap.id === 'M2-GW-DIRECT-CONNECT').evidenceOwnerTask = 'P1R-M2-001';
  }, /M2 Gateway runtime gap responsibility drifted: M2-GW-DIRECT-CONNECT/);
  assertMutationFails((document) => {
    document[extension].m2RuntimeGaps.find((gap) => gap.id === 'M2-GW-RUNTIME-EVIDENCE').finalGateTask = 'P1R-M2-001';
  }, /M2 Gateway runtime gap responsibility drifted: M2-GW-RUNTIME-EVIDENCE/);
  assertMutationFails((document) => {
    document[extension].m2RuntimeGaps.find((gap) => gap.id === 'M2-GW-CSRF').status = 'CLOSED';
  }, /fields do not match lifecycle state|closure manifest must belong|closure requires/);
});

test('R5 admits only the bound workspace schema and scoped recovery read', () => {
  for (const change of [
    doc => { doc.paths['/api/v1/admin/recovery/recoveries/{recoveryId}'].get.security = []; },
    doc => { doc.paths['/api/v1/admin/recovery/recoveries/{recoveryId}'].get['x-authorization'].requiredPermission = 'content.read'; },
    doc => { doc.paths['/api/v1/assessment/study-rounds'].get.security = []; },
    doc => { doc.paths['/api/v1/admin/recovery/recoveries'].get['x-authorization'].requiredPermission = 'content.read'; },
    doc => { doc.components.schemas.B9ReleaseWorkspaceItem.properties.allowedActions.items.enum.push('BYPASS'); },
    doc => { delete doc.components.schemas.B9ContentVersionSummary.properties.stateVersion; },
  ]) assert.ok(m2001CompatibilityChanges(change).length > 0);
});
