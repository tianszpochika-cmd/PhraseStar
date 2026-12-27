# 架构决策记录

当前有效 ADR 是开发约束的一部分。v2 的后端目标架构、服务边界和新任务拆分必须同时阅读 ADR-0009、ADR-0010、涉及客服/隐私边界时的 ADR-0014，以及对应的架构能力矩阵。

## 当前有效 ADR

| 编号 | 决策 | 状态 |
| :--- | :--- | :--- |
| [ADR-0001](0001-modular-monolith-first.md) | 模块化单体优先 | superseded（后端目标由 ADR-0010 取代；迁移期仍适用于旧 `core-api`） |
| [ADR-0002](0002-mobile-tauri-first.md) | 移动端 App 采用 Tauri 2.0 主线 | superseded（移动端随 [ADR-0004](0004-stack-switch-uniapp-springboot.md) 改用 uni-app 原生渲染；Tauri/RN 路线分析作为历史参考保留） |
| [ADR-0003](0003-core-api-nestjs-first.md) | Core API 采用 Node.js (NestJS) | superseded（随 [ADR-0004](0004-stack-switch-uniapp-springboot.md) 改用 Java / Spring Boot 3；NestJS 评估作为历史参考保留） |
| ADR-0004 | Vue 3 + uni-app + Spring Boot 3 主线 | superseded（当前前端矩阵见 [ADR-0008](0008-four-frontend-projects-and-platform-targets.md)；当前后端/事件平台见 [ADR-0010](0010-java25-microservices-gateway-iam.md)） |
| ADR-0005 | 保留 Python FastAPI AI 编排层 | accepted |
| [ADR-0006](0006-database-switch-mysql.md) | MySQL 8.x + Redis 7.x 数据主线 | accepted |
| ADR-0007 | Phase 1 范围与 Agent/DoD 治理基线 | accepted |
| ADR-0008 | 四个前端项目与平台目标归属 | accepted |
| ADR-0009 | v2-980plus 设计与开发任务重基线 | accepted |
| ADR-0010 | Java 25 LTS + 微服务 + Gateway + IAM/RBAC | accepted |
| [ADR-0011](0011-oidc-idp-selection-gate.md) | 外部身份提供方方案废止 | superseded / 仅保留迁移审计线索；当前认证基线见 [ADR-0013](0013-self-owned-jwt-authentication-center.md) |
| ADR-0012 | JWT Bearer（Access Token）与四端会话基线 | accepted / 由 ADR-0013 补充签发边界 |
| ADR-0013 | 自有 JWT 认证中心 | accepted / 当前正式登录基线 |
| ADR-0014 | Phase 1 客服与隐私编排事实所有权 | accepted |
| ADR-0015 | 事件传输与 Outbox 的标准形状 | accepted |
| [ADR-0016](0016-service-identity-and-internal-token-issuance.md) | 服务身份与内部令牌签发 | accepted |
| [ADR-0017](0017-access-token-eligibility-claims.md) | 访问令牌签发侧补齐学习资格 claims | accepted |
| [ADR-0018](0018-learner-permission-allowlist-and-learning-route-wiring.md) | 学习者权限 allow-list 与学习域 v2 路由接线 | accepted |
| [ADR-0019](0019-consent-enforcement-on-consumer-side.md) | 同意撤回的消费侧执行与学习域同意门 | accepted |
| [ADR-0020](0020-attempt-grading-partial-and-item-id-precision.md) | 判分的部分提交与题 ID 精度 | accepted |
| [ADR-0021](0021-commerce-order-chain-403-mask.md) | commerce 订单链 403 的原因 | accepted |
| [ADR-0022](0022-media-issuance-gap-pending-decision.md) | media 读取的签发缺口 | accepted（决策 A） |
| [ADR-0023](0023-b3-read-api-gap.md) | B3 六技能读接口缺失 | open |
| [ADR-0024](0024-ui-onboarding-contract-alignment.md) | 开户链的 UI 与服务端契约对齐 | accepted |
| [ADR-0025](0025-staff-ticket-lifecycle.md) | staff 解锁与工单管理链 | accepted |
| [ADR-0026](0026-content-publish-run.md) | 内容发布全链 | accepted |
| [ADR-0027](0027-plan-wiring-pin-ensure-home.md) | 计划接线、ensure 触发与 home 投影归属 | accepted |
| [ADR-0028](0028-risk-merged-into-governance.md) | RISK 并入治理页 | accepted |
| [ADR-0029](0029-local-object-storage-source-build.md) | 本地对象存储从固定官方源码构建 | 仅本地维护采用 |
| [ADR-0030](0030-mobile-vite-security-peer.md) | 移动端 Vite 安全覆盖 | accepted（仅当前依赖组合） |
| [ADR-0031](0031-dev-dependency-overrides.md) | 官网构建依赖的定向版本约束 | 见文件 |
| [ADR-0032](0032-first-release-scope.md) | 首发范围、定级反馈与仓库可见性 | accepted |
| [ADR-0033](0033-account-privacy-runtime.md) | 删除账号、数据导出与录音保留的运行方式 | accepted |
| [ADR-0034](0034-support-text-ticket-runtime.md) | 文字工单的正文存储与处理方式 | accepted |
| [ADR-0035](0035-outbox-recorded-state.md) | 发件箱里不外发的事件 | accepted |
| [ADR-0036](0036-isolated-local-ai-storage.md) | 本地 Phase 2 实验会话和恢复 | 仅本地实验采用 |
| [ADR-0037](0037-local-review-due.md) | 本地隔离的到期复习站内提醒 | proposed，限合成数据实验 |
| [ADR-0038](0038-local-synthetic-mail.md) | 本机合成邮箱与密码重置 | 仅本地实验采用 |

ADR-0001、ADR-0002、ADR-0003 与 ADR-0004 均为 superseded 但不删除，保留用于解释 `core-api`、移动端与技术栈选型的迁移来源和已放弃路线；编号连续，不留空号。Git 历史仅用于审计，不作为当前开发依据。

本地运行补充：[ADR-0029：本地对象存储从固定官方源码构建](0029-local-object-storage-source-build.md)（仅本地维护采用，正式发布与供应链验收单独判断）。

[ADR-0030: Mobile Vite security peer override](0030-mobile-vite-security-peer.md) accepted for this application composition; native and full CI remain pending.

[ADR-0031 官网构建依赖的定向版本约束](0031-dev-dependency-overrides.md) 记录本轮依赖更新、Node 20 验证边界与退出条件。

[ADR-0032 首发范围、定级反馈与仓库可见性](0032-first-release-scope.md) accepted，2026-12-24 由项目负责人确认。
