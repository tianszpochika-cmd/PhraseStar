// Exact additive delta above the separately verified L01…48 document.
// The caller verifies BOTH semantic digests. Never derive a digest from the working tree.
export const CURRICULUM_SHA256 = 'bc038bc79b1404c6df1db4d9f32ae67dcb326ef2ea5e2ad6cd560d0a790cfa6b';
const additionalRules = ['admin-local-commerce','local-notification-refresh'];
const routes = ['/api/v1/admin/content-commands/placement/editions','/internal/v1/content/placement-bank/draw',
  '/api/v1/admin/content-commands/curriculum/explanations','/internal/v1/content/assessment-snapshots/{contentVersionId}/review',
  '/api/v1/learning/stats/study-time','/api/v1/assessment/local-skills','/internal/v1/content/local-skill-materials/{version}',
  '/internal/v1/content/placement-bank/repair-variant','/api/v1/games/local/rounds','/api/v1/games/local/growth',
  '/api/v1/commerce/local-sandbox','/api/v1/admin/commerce/local-sandbox','/api/v1/learning/stats/daily-archives',
  '/api/v1/social/local/study-room','/api/v1/support/tickets/{ticketId}/local-files',
  '/api/v1/admin/ops/tickets/{ticketId}/local-files','/internal/v1/media/local-support-objects',
  '/api/v1/notifications/local-review/consent','/api/v1/notifications/local-review/refresh',
  '/internal/v1/learning/admin/local-activity','/api/v1/admin/ops/local-lab',
  '/api/v1/admin/recovery/local-lab','/internal/v1/audit/local-lab',
  '/api/v1/admin/content-commands/curriculum/outline','/api/v1/content/learner/curriculum/outline',
  '/api/v1/iam/local-email-confirmation'];
const schemas = ['CurriculumPlanSeed','PlacementEditionLevel','PlacementEditionGoal','PlacementEditionStatus',
  'PlacementEditionItem','PlacementEditionItems','PlacementEditionSummary','PlacementEditionDetail',
  'PlacementEditionWorkspace','PlacementEditionCommand','PlacementEditionReceipt',
  'CurriculumExplanationText','CurriculumExplanationImport','CurriculumReviewRead','CurriculumReviewResponse',
  'PracticeActivitySignal','PracticeActivityReceipt','PracticeStudyTimeMonth',
  'LocalSkillQuestion','LocalSkillRule','LocalSkillMaterials','LocalSkillRound','LocalSkillResult',
  'LocalSkillRepairMaterials','LocalSkillSummary','LocalSkillRepair','LocalSkillProgress',
  'LocalMailboxCommand','LocalMailboxStatus',
  'LocalSkillState','LocalSkillReceipt','LocalSkillCommand','B10RepairProgress','B10RepairVariant',
  'LocalGameCode','LocalGameCommand','LocalGameView','LocalSkillPhonetics',
  'LocalGrowthOutfit','LocalGrowthRoom','LocalGrowthCommand','LocalGrowthReceipt',
  'LocalGrowthAward','LocalGrowthRank','LocalGrowthView','LocalCommerceSku','LocalCommerceOrder','LocalMembershipState',
  'LocalCommerceWorkspace','LocalMembershipCommand','LocalCommerceCommand','LocalCommerceReceipt',
  'DailyPracticeArchiveCommand','DailyPracticeArchive','LocalRoomPreset','LocalRoomCommand','LocalRoomReceipt',
  'LocalRoomSeat','LocalRoomVisit','LocalRoomFocus','LocalRoomSignal','LocalRoomView',
  'LocalTicketFile','LocalTicketFiles','LocalTicketCommand','LocalTicketReceipt','LocalSupportObjectRequest','LocalSupportObject',
  'LocalReviewConsent','LocalReviewConsentCommand','LocalReviewRefreshCommand','LocalReviewRefresh',
  'LocalActivityCounts','LocalActivitySample','LocalOperationCase','LocalOperationCases','LocalOperationCommand',
  'LocalRecoveryCommand','LocalRecoveryTask','LocalRecoveryTasks','LocalOperationReport','LocalRecoveryOutcome',
  'LocalAuditJob','LocalAuditOutcome','B10DailyBudget','B10DailyAssignment',
  'LocalOutlineWord','LocalOutlineSkill','LocalOutlineUnit','LocalOutlineChapter','LocalOutlineBook','LocalOutlineVersion',
  'LocalOutlineWorkspace','LocalOutlineCommand','LocalOutlineReceipt','LocalShelfUnit','LocalShelfChapter','LocalShelfLesson','LocalOutlineShelf'];
const repairFields = [
  ['B10LearningPlan','properties','dailyBudget'],
  ['B10LearningPlan','properties','items'],
  ['B10CurrentPlanSummary','properties','dailyBudget'],
  ...['estimatedMinutes','estimateVersion'].map(k=>['B10LearningPlanTask','properties',k]),
  ...['estimatedMinutes','estimateVersion','budgetLane','primaryReasonCode','candidateId']
    .map(k=>['B10CurrentPlanSummary','properties','tasks','items','properties',k]),
  ...['B2Mistake','B10VerifiedPracticeAssignment','B10VerifiedPracticeReceipt','B10LearningPlanTask']
    .map(name=>[name,'properties','repairProgress']),
  ...['practiceKind','practiceTargetId'].map(key=>['B10LearningPlanTask','properties',key]),
  ...['practiceKind','practiceTargetId','taskType','repairProgress']
    .map(key=>['B10CurrentPlanSummary','properties','tasks','items','properties',key]),
];
const ownerOf = (doc, path) => path.slice(0,-1).reduce((o,k)=>o?.[k],doc?.components?.schemas);
const plan = '/internal/v1/content/placement-bank/plan-items';
const metrics = '/api/v1/admin/ops/metrics';
export const integratedBindings = [
  ['iam-domain','iam-domain.local-mailbox'],
  ['admin-content', 'admin-content.local-outline'],
  ['content-domain', 'content-domain.local-outline'],
  ['admin-content', 'admin-content.placement-editions'],
  ['admin-content', 'admin-content.curriculum-explanations'],
  ['learning-domain', 'learning-domain.daily-archives'],
  ['learning-domain', 'learning-domain.study-time'],
  ['assessment-domain', 'assessment-domain.local-skills'],
  ['games-domain', 'games-domain.local-rounds'],
  ['games-domain', 'games-domain.local-growth'],
  ['commerce-domain', 'commerce-domain.local-sandbox'],
  ['social-domain', 'social-domain.local-study-room'],
  ['support-domain', 'support-domain.local-ticket-files'],
  ['admin-recovery', 'admin-recovery.local-lab'],
  ['admin-domain', 'admin-domain.local-lab'],
  ['admin-domain', 'admin-domain.local-ticket-files'],
  ['notifications-domain', 'notifications-domain.local-review-consent'],
];
function targets(doc, rule) {
  const executions = doc?.['x-p1r-gateway-boundary']?.routeExecutions;
  return Array.isArray(executions) ? executions.find(r => r?.ruleId === rule)?.projections : undefined;
}

export function beforeCurriculum(current) {
  const doc = structuredClone(current);
  for (const name of ['routeRules','routeExecutions']) {
    const rules = doc?.['x-p1r-gateway-boundary']?.[name];
    for (const id of additionalRules) {
      const index = Array.isArray(rules) ? rules.findIndex(row=>row?.ruleId===id) : -1;
      if (index < 0) return;
      rules.splice(index,1);
    }
  }
  for (const [rule, id] of integratedBindings) {
    const bindings = targets(doc, rule);
    const index = Array.isArray(bindings) ? bindings.findIndex(b=>b?.projectionId===id) : -1;
    if (index < 0) return;
    bindings.splice(index,1);
  }
  const params = doc?.paths?.[plan]?.get?.parameters;
  const metricParams = doc?.paths?.[metrics]?.get?.parameters;
  if (!Array.isArray(metricParams) || metricParams.length!==5 ||
      metricParams.slice(2).map(p=>p.name).join(',')!=='metricVersion,from,to') return;
  metricParams.splice(2,3);
  const props = doc?.components?.schemas?.PlacementBankPlanItems?.properties;
  if (!Array.isArray(params) || params.length !== 3 || params[1]?.name !== 'includeCurriculum'
      || params[2]?.name !== 'placementVersionId' || !props?.curriculumItems) return;
  params.splice(1, 2);
  delete props.curriculumItems;
  for (const path of repairFields) {
    const owner = ownerOf(doc,path);
    if (!owner || !Object.hasOwn(owner,path.at(-1))) return;
    delete owner[path.at(-1)];
  }
  for (const key of routes) delete doc.paths[key];
  for (const key of schemas) delete doc.components.schemas[key];
  return doc;
}

export function applyCurriculum(doc, current) {
  if (!beforeCurriculum(current)) return false;
  for (const name of ['routeRules','routeExecutions']) {
    const rules = current['x-p1r-gateway-boundary'][name];
    for (const id of additionalRules) {
      const index = rules.findIndex(row=>row.ruleId===id);
      doc['x-p1r-gateway-boundary'][name].splice(index,0,structuredClone(rules[index]));
    }
  }
  for (const [rule, id] of integratedBindings) {
    const bindings = targets(doc, rule);
    const next = targets(current, rule);
    const index = next.findIndex(b=>b?.projectionId===id);
    if (!Array.isArray(bindings) || index < 0) return false;
    bindings.splice(index, 0, structuredClone(next[index]));
  }
  doc.paths[plan].get.parameters.push(...structuredClone(current.paths[plan].get.parameters.slice(1)));
  doc.paths[metrics].get.parameters.push(...structuredClone(current.paths[metrics].get.parameters.slice(2)));
  doc.components.schemas.PlacementBankPlanItems.properties.curriculumItems =
    structuredClone(current.components.schemas.PlacementBankPlanItems.properties.curriculumItems);
  for (const path of repairFields) {
    const owner = ownerOf(doc,path);
    if (!owner || Object.hasOwn(owner,path.at(-1))) return false;
    owner[path.at(-1)] = structuredClone(ownerOf(current,path)[path.at(-1)]);
  }
  for (const key of routes) doc.paths[key] = structuredClone(current.paths[key]);
  for (const key of schemas) doc.components.schemas[key] = structuredClone(current.components.schemas[key]);
  return true;
}
