# 设计文档总索引

> **dev 分支入口校正（2026-10-06）：设计总索引；本分支执行入口以项目状态页为准。** 本分支只按[项目状态](../STATUS.md)接手；本文业务范围、架构、分期与运行规则继续有效；任务认领与当前验收只按项目状态页，不将历史状态迁移为 R1 验收。

> **设计基线**：`v2-980plus/` 是下一轮开发唯一的全量业务设计与需求落地基线；`requirements/` 提供来源证据、编号和法规边界。既有 v1 设计包/B0–B6 只作历史与迁移参考，不能覆盖 v2。当前设计面向 Phase 1 18+ 成人/大学生，无生成式 AI；Phase 2/3 设计在对应阶段启动并满足前置条件后新增。后端技术绑定 Java 25 微服务、Gateway、IAM/RBAC，认证会话以 [ADR-0012](../10-decisions/0012-jwt-bearer-access-token-and-session.md) 与 [ADR-0013](../10-decisions/0013-self-owned-jwt-authentication-center.md) 为准，见 [v2 微服务架构](../02-architecture/v2-microservices-architecture.md)。

## 当前可用文档

- **[设计定稿基线（2026-12-24）](design-baseline-2026-12-24.md)：各端 Figma 定稿、使用规则和已取代资料，做界面前先读。**
- design-system.md：全局品牌、视觉和跨端原则。
- immersive-frontend-architecture.md：沉浸式前端、动效和性能降级架构。
- phase-1/：Phase 1 UI/UX 设计包 v1.0（Historical / Superseded，仅迁移参考），包括信息架构、学习地图、词汇、语法、听力、阅读、口语自练、写作、考试、游戏化、商业化、后台、组件和验收清单；当前入口见 `v2-980plus/`。
- phase-2/AI成人学习与AI服务详细设计.md：Phase 2 成人 AI、语音、数字人、RAG 与 AI 社交能力设计。
- phase-2/AI成人学习与实时交互UIUX详细设计.md：Phase 2 AI 页面、实时会话、状态、降级和四端 UI/UX 追溯。
- phase-3/K12未成年人教师机构与合规详细设计.md：Phase 3 K12、未成年人、监护、教师机构和合规设计。
- phase-3/K12未成年人教师机构UIUX与页面状态详细设计.md：Phase 3 K12/家长/教师/机构路由、Gate、页面状态和跨端 UI/UX 追溯。
- phase-1/full-coverage/：Phase 1 原子功能与 UI/UX 追溯补充设计（Historical / Superseded，仅迁移参考）；当前入口见 `v2-980plus/`。
- shared/全局横向设计基线.md：跨阶段 API、数据、状态、权限、审计、性能和四项目边界。
- [v2-980plus/](v2-980plus/README.md)：唯一的 v2 全量设计包，包含统一交互模板、四项目 IA、Phase 1/2/3 域级设计、980 行逐条登记册、追溯矩阵、架构映射和一致性审核；`V2-EXT-*` 属于 v2 范围，但需细化签收后才可实施。
- traceability/：功能总账、PRD 章节归属、原子需求清单、设计登记册、用户故事和冲突签收。

## v2 开发前必读

- 业务设计单元与实现范围：`v2-980plus/`（优先于 v1 设计包）。
- 后端服务/权限/数据/事件：`../02-architecture/v2-microservices-architecture.md` 与 `v2-platform-capability-matrix.md`。
- 任务重基线：`v2-980plus/11-架构映射与任务重基线.md`、ADR-0009/0010/0011/0012。

## 设计阶段边界

- Phase 1：18+，标准语言学习，无生成式 AI、AI 发音评分、AI 数字人和开放式自由聊天。
- Phase 2：成人 AI Tutor、语音评测、数字人、雅思/托福、职场和出海设计。
- Phase 3：完成资质、版权和未成年人保护后，新增 K12/高中设计。

## Agent 阅读规则

所有页面设计必须能追溯到 PRD 章节、用户故事、路由、权限、埋点和验收标准。历史 HTML/PDF 不作为设计事实源。

## 历史资料索引

仅供追溯。当前开发范围和进度见[项目状态](../STATUS.md)。

- [设计资源](phase-1/assets/README.md)
- [Phase 1 全量覆盖补充设计](phase-1/full-coverage/README.md)
- [Phase 1 UI/UX 设计文档（v1.0，历史包）](phase-1/README.md)
- [语学星 Phase 1 UI/UX 设计总册 v1.0](phase-1/语学星_Phase1_UIUX设计总册_v1.0.md)
- [Phase 2 设计：AI 成人学习](phase-2/README.md)
- [Phase 3 设计：K12 与未成年人](phase-3/README.md)
- [全局横向设计基线](shared/README.md)
- [全量需求—设计追溯中心](traceability/README.md)
- [关键用户流程](ux-flows.md)
- [管理端演示入口](v2-980plus/redesign/mockups/webDemo/admin/DEMO-GUIDE.md)
- [学员网页端 · 第二版静态演示](v2-980plus/redesign/mockups/webDemo/learner-web/README.md)
- [移动端静态交互原型演示指南（2026-10-01 更新）](v2-980plus/redesign/mockups/webDemo/mobile/DEMO-GUIDE.md)
- [随身学习静态原型](v2-980plus/redesign/mockups/webDemo/mobile/README.md)
- [静态 Demo 逐页精修清单（R2）](v2-980plus/redesign/mockups/webDemo/POLISH-CHECKLIST.md)
- [语学星 · 第二版静态 Demo UI/UX 重做](v2-980plus/redesign/mockups/webDemo/README.md)
- [完整合成预览工作流](v2-980plus/redesign/mockups/webDemo/shared/preview-workflows-README.md)
- [本地资源、存储失败与键盘边界独立检查](v2-980plus/redesign/mockups/webDemo/shared/qa-boundaries-README.md)
- [学习端次要功能独立浏览器检查](v2-980plus/redesign/mockups/webDemo/shared/qa-secondary-README.md)
- [B4 规范文档（多语言字段规范）](v2-980plus/single-tenant-direct-operation/B4/README.md)
- [B4-01 单词语言缎带交付（TENANT-B4-01）](v2-980plus/single-tenant-direct-operation/B4-01-language-ribbon.md)
- [B4-02 音标库分语言交付（TENANT-B4-02）](v2-980plus/single-tenant-direct-operation/B4-02-phonetics-language.md)
- [B4-03 目标类型收敛交付（TENANT-B4-03）](v2-980plus/single-tenant-direct-operation/B4-03-goal-convergence.md)
- [B4-04 词汇类别扩展机制交付（TENANT-B4-04）](v2-980plus/single-tenant-direct-operation/B4-04-pos-morphology.md)
- [B4-05 句子/题目种类扩展交付（TENANT-B4-05）](v2-980plus/single-tenant-direct-operation/B4-05-item-kinds.md)
- [B4-06 学习任务类型扩展交付（TENANT-B4-06）](v2-980plus/single-tenant-direct-operation/B4-06-learning-tasks.md)
- [B4-07 法语种子包 + 德语管线交付（TENANT-B4-07）](v2-980plus/single-tenant-direct-operation/B4-07-seed-packs.md)
- [B4-08 判分与排序本地化交付（TENANT-B4-08）](v2-980plus/single-tenant-direct-operation/B4-08-scoring-locale.md)
- [B4-09 UI 语言包骨架交付（TENANT-B4-09）](v2-980plus/single-tenant-direct-operation/B4-09-i18n-skeleton.md)
