// Reviewed additive layer over the ADR-0034 contract at 41957b21. Only these
// leaves may differ. An omitted "before" is an assertion of previous absence.
// Neither the working tree nor a mutable ref supplies the allowed new values.
import { isDeepStrictEqual } from 'node:util';

export const LOCAL_LEARNING_OPENAPI_SHA256 = '00078f12570cb496a6492fb042ef580443be97b18eb348b8d413315ee0b0db69';
const changes = [
  {
    path: ["components","schemas","B9ContentDraftInput","properties","preserveSealedMaterial"],
    after: {"type":"boolean","default":false,"description":"仅用于单条 SAVE_DRAFT，必须指定 targetVersionNumber。为 true 时在版本锁内复制原版阅读文章与可判分题，重新生成私有封签。不得同时提交 readingArticle、gradableQuestions 或 seal。该选项不继承审核结论、发布状态或授权。","x-commands":["SAVE_DRAFT"],"x-batch-import":"denied"},
  },
  {
    path: ["components","schemas","B9ContentDraftInput","properties","gradableQuestions","x-optional-absence"],
    before: "omitted means the new version has no gradableQuestions; required items stay unchanged and are not inferred into this array",
    after: "Unless preserveSealedMaterial is explicitly true, omission removes gradableQuestions. Never inferred from items.",
  },
  {
    path: ["components","schemas","B9ContentDraftInput","properties","readingArticle","description"],
    before: "可选。只随既有 CREATE_DRAFT 或 SAVE_DRAFT 的 content 提交。省略表示该版本没有阅读文章。importB9ContentBatch 拒绝本字段，且批量导入不是发布或 B3 绑定。此元数据不修改 B9ContentCommandRequest 的字段、枚举、oneOf 或 x-command-field-policy。",
    after: "可选。只随 CREATE_DRAFT 或 SAVE_DRAFT 的 content 提交。未启用 preserveSealedMaterial 时，省略表示该版本没有阅读文章。批量导入拒绝本字段。",
  },
  {
    path: ["components","schemas","B9ReadingArticleAuthoring","x-optional-absence"],
    before: "omitted means the new version has no readingArticle; required items and optional gradableQuestions stay unchanged and are not inferred into this object",
    after: "Unless preserveSealedMaterial is explicitly true, omission removes readingArticle. Never inferred from items or gradableQuestions.",
  },
  {
    path: ["paths","/api/v1/mastery/mistakes","get","parameters"],
    before: [{"$ref":"#/components/parameters/Cursor"},{"$ref":"#/components/parameters/PageSize"}],
    after: [{"$ref":"#/components/parameters/Cursor"},{"$ref":"#/components/parameters/PageSize"},{"in":"query","name":"includeRepairAvailability","required":false,"schema":{"type":"boolean","default":false},"description":"Request an answer-free availability check. This never opens an assignment."}],
  },
  {
    path: ["paths","/api/v1/mastery/mistakes","get","description"],
    after: "Rows may include B2Mistake.variantStatus. CHECK_PUBLISHED is unconfirmed. Only requests with includeRepairAvailability=true may receive AVAILABLE or NO_VARIANT for the matched content version. PASSED and NO_VARIANT have no repair action.",
  },
  {
    path: ["paths","/api/v1/assessment/placement/sessions/{sessionId}","get","parameters"],
    before: [{"$ref":"#/components/parameters/B10SessionId"}],
    after: [{"name":"sessionId","in":"path","required":true,"description":"The literal latest resolves the caller's newest session by startedAt then sessionId within the authenticated tenant. 404 if absent. Read only. Writes and retests always require the concrete asess_ identifier returned in the response.","schema":{"type":"string","pattern":"^(latest|asess_[A-Za-z0-9._:-]{8,127})$"}}],
  },
  {
    path: ["paths","/api/v1/assessment/mistakes","get","responses","200","description"],
    before: "Cursor page of owner-scoped mistake facts",
    after: "Cursor page of owner-scoped mistake facts. A question from the learner's assessed session can include the source content version used to verify a published repair.",
  },
  {
    path: ["paths","/api/v1/assessment/mistakes","get","responses","200","content","application/json","schema","allOf","1","properties","data","properties","items","items","additionalProperties"],
    after: true,
  },
  {
    path: ["paths","/api/v1/assessment/mistakes","get","responses","200","content","application/json","schema","allOf","1","properties","data","properties","items","items","properties"],
    after: {"contentVersionId":{"$ref":"#/components/schemas/B10Int64Id"}},
  },
  {
    path: ["paths","/internal/v1/content/placement-bank/plan-items","get","x-contract","answerProtection"],
    before: "task seeds carry identifiers and display order only; stems, options and answer rules never cross this boundary",
    after: "task seeds carry identifiers, display order and optional repair availability only; stems, options and answer rules never cross this boundary",
  },
  {
    path: ["paths","/internal/v1/content/placement-bank/plan-items","get","parameters"],
    after: [{"in":"query","name":"includeRepairAvailability","required":false,"schema":{"type":"boolean","default":false},"description":"Include whether each item has a distinct published related question at this version. No variant ids or answers are exposed."}],
  },
  {
    path: ["components","schemas","B2Mistake","properties","variantStatus"],
    after: {"type":"string","enum":["CHECK_PUBLISHED","AVAILABLE","NO_VARIANT","PASSED"],"description":"Optional on older projections. AVAILABLE and NO_VARIANT describe a published relation at the source version. CHECK_PUBLISHED means availability is unknown. Opening practice revalidates access and availability. PASSED means this repair has been completed."},
  },
  {
    path: ["components","schemas","PlacementBankPlanSeed","properties","hasRepairVariant"],
    after: {"type":"boolean","description":"Only returned when requested. True when a distinct, related question is published for the same content version. Omission is unknown."},
  },
  {
    path: ["components","schemas","B9GradableQuestionInput","description"],
    before: "管理端草稿中的一道闭集可判分题。只含 itemId、stem、options 与 answerRule。不是 ContentItemUpsertInput 的 qi_ 行，也不替换 B9ContentItemDefinition。",
    after: "管理端草稿中的一道闭集可判分题。必填 itemId、stem、options 与 answerRule，阅读题可另选 evidenceBlockId。独立于 ContentItemUpsertInput 的 qi_ 行及 B9ContentItemDefinition。",
  },
  {
    path: ["components","schemas","B9GradableQuestionInput","properties","evidenceBlockId"],
    after: {"type":"string","pattern":"^block-([1-9][0-9]{0,3}|10000)$","description":"可选。引用同一版本 readingArticle 中从 1 起的段落，缺文章或越界拒绝整份草稿。发布时只投影段落标识，不投影答案规则。"},
  },
];

function project(document, from, to) {
  for (const change of changes) {
    const parent = change.path.slice(0, -1).reduce((obj, key) => obj?.[key], document);
    const key = change.path.at(-1);
    if (!parent || typeof parent !== 'object'
        || Object.hasOwn(parent, key) !== Object.hasOwn(change, from)
        || !isDeepStrictEqual(parent[key], change[from])) return false;
    if (Object.hasOwn(change, to)) parent[key] = structuredClone(change[to]);
    else delete parent[key];
  }
  return true;
}

// The existing multi-stage verifier still has to reconstruct the exact ADR-0034
// result from its independent Git source before the new layer can be applied.
export function previousLearningContract(current) {
  const previous = structuredClone(current);
  return project(previous, 'after', 'before') ? previous : undefined;
}

export function applyLearningChanges(previous) {
  return project(previous, 'before', 'after');
}
