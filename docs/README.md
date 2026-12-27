# 语学星文档中心

本目录是产品与研发文档的**总入口**。文档的事实源优先级、Phase 1 范围冻结、跨域数据所有权与文件命名规范，统一由 [00-vision/document-governance.md](00-vision/document-governance.md) 规定；本索引与治理规则冲突时，以治理规则为准。

## 从哪里开始

1. [项目状态](STATUS.md)：唯一的进度页。
2. [设计定稿基线](06-design/design-baseline-2026-12-24.md)：各端以哪份 Figma 为准。
3. [AGENTS](../AGENTS.md)：开发规则。
4. [本地开发计划](06-design/v2-980plus/redesign/local-development-plan.md)列出九批任务、依赖与验收标准。

## 文档写在哪里

| 要写的内容 | 位置 | 做法 |
|---|---|---|
| 进度、下一步、已知限制、待决定事项 | [STATUS](STATUS.md) | 直接改原文，不追加日记 |
| 界面设计变更 | [设计定稿基线](06-design/design-baseline-2026-12-24.md) | 改 Figma，并在变更记录加一行 |
| 测试结果 | [剩余场景清单](takeover/qa4c-remaining-scenarios-2026-12-24.md)，新一轮测试在 [takeover/](takeover/README.md) 建一份 | 写明提交、范围和未测项 |
| 业务规则、功能范围 | [v2-980plus/](06-design/v2-980plus/README.md) | 先改规则，再改代码 |
| 产品范围、架构或技术选型的决定 | [10-decisions/](10-decisions/README.md) | 新增 ADR |
| 接口、事件 | `packages/contracts/` 与 [05-api/](05-api/README.md) | 先改契约，再改代码 |
| 启动、部署、排障 | [07-operations/](07-operations/README.md) | 直接改原手册 |
| 每次改动的摘要 | [CHANGELOG](../CHANGELOG.md) | 顶部加一条，写结果和限制 |

规则：

- 同一件事只在一处写结论，其他地方放链接。
- 不新建交接、暂停、恢复、预留或会话日志文件。
- 有日期的测试和签收记录不改写。情况变了就更新 STATUS。
- 作废的文档直接删除，需要时从 Git 历史取回。`evidence/` 和 `artifacts/` 的文件带校验值，不要改动。
- 新建文档须从所在目录的 README 链接，命名见[文档治理](00-vision/document-governance.md#6-文档文件命名规范)。

## 目录地图

| 目录 | 定位 | 索引 |
|---|---|---|
| `00-vision/` | 产品愿景、用户画像、仓库结构、**文档治理规则** | [README](00-vision/README.md) |
| `01-research/` | 市场假设与竞品研究（研究输入，非事实源） | [README](01-research/README.md) |
| `02-architecture/` | 系统架构、微服务边界、数据与事件主线、安全边界、本地端口 | [README](02-architecture/README.md) |
| `03-ai/` | AI 能力设计、评测与提示词治理（Phase 2 预留） | [README](03-ai/README.md) |
| `04-content/` | 内容模型、课程框架与内容质量 | [README](04-content/README.md) |
| `05-api/` | API 通用约定与 OpenAPI 片段 | [README](05-api/README.md) |
| `06-design/` | **设计主干**：设计系统、v2-980plus 全量设计、分阶段设计、追溯矩阵 | [README](06-design/README.md) |
| `07-operations/` | 本地开发、运行手册与带日期的验证快照 | [README](07-operations/README.md) |
| `08-compliance/` | 中国大陆合规、审查基线与首发执行清单 | [README](08-compliance/README.md) |
| `09-roadmap/` | 分期路线与关键指标 | [README](09-roadmap/README.md) |
| `10-decisions/` | 架构决策记录（ADR） | [README](10-decisions/README.md) |
| `takeover/` | 业务测试、签收和验收记录 | [README](takeover/README.md) |
| `technical-specs/` | 技术规格与模块级详细设计 | [README](technical-specs/README.md) |

## 按任务的阅读路径

- **了解实际能用的功能**：先看[项目状态](STATUS.md)的已知限制，细节见 2026-12-11 的[功能盘点](takeover/LOCAL-FEATURE-AUDIT-20261211.md)。
- **接手开发**：[项目状态](STATUS.md) → [设计定稿基线](06-design/design-baseline-2026-12-24.md) → [AGENTS](../AGENTS.md) → [R1 卡计划](06-design/v2-980plus/redesign/dev-plan-R1.md) → [目标架构](02-architecture/v2-microservices-architecture.md)。
- **查任务与验收状态**：[项目状态](STATUS.md) → [验收与签收记录](takeover/README.md)。[P1R 台账](../requirements/backlog/v2-phase1-rebaseline/02-编号任务台账.md)只保留原计划状态，不是任务队列。
- **改接口或数据结构**：先看 [05-api/](05-api/README.md) 与 `packages/contracts/`，并判断是否需要新增 ADR。
- **查运行手册与验证结论**：[07-operations/](07-operations/README.md)；带日期的验证记录为对应环境的快照，不代表当前状态。
- **理解选型原因**：[10-decisions/](10-decisions/README.md)，重点 ADR-0009/0010/0012/0013/0014。

## 文档检查

- 门禁命令：`node scripts/check-dod.mjs --json`（`--strict` 将警告提升为失败）。
- 文档链接与索引审计：`node scripts/audit/doc-audit.mjs --json`；该检查器对 `:行号` 等写法和历史证据的判定需人工核对。
- 最近一次体系审计：[00-vision/document-audit-2026-09-10.md](00-vision/document-audit-2026-09-10.md)。
