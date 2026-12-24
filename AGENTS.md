# 语学星开发规则

适用于所有参与开发的人和 Agent。本页只写必须遵守的规则，细节见链接。规则冲突时按[文档治理](docs/00-vision/document-governance.md#1-文档事实源与优先级)处理。

## 0. 开工前

1. 读[项目状态](docs/STATUS.md)，按“下一步”工作。它是唯一的进度页。
2. 做界面读[设计定稿基线](docs/06-design/design-baseline-2026-12-24.md)，四端均已定稿。
3. 首发只做词汇、语法、阅读和复习，见 [mvp-scope](requirements/mvp-scope.md)。
4. 业务规则查 [R1 卡计划](docs/06-design/v2-980plus/redesign/dev-plan-R1.md)、[业务链](docs/06-design/v2-980plus/redesign/business-chains.md)和[交互链](docs/06-design/v2-980plus/redesign/interaction-chains.md)。修复和补测引用原卡号。

不要做的事：

- 不从旧台账领取任务。[v2-phase1-rebaseline](requirements/backlog/v2-phase1-rebaseline/README.md)（`P1R-*`）、B/DEV/G 和 PAGE-P1 只作追溯和冻结门禁。
- 不替项目负责人决定 STATUS 中“上线前再处理”的事项，开发期间也不用反复提醒。
- 不新建交接、暂停或恢复文件，见[文档写在哪里](docs/README.md#文档写在哪里)。
- 不提交账号、密码、Token、私钥、个人信息、原始录音和 `.runtime/` 内容。

## 1. 产品边界

- 学习主线：目标 → 练习 → 反馈 → 复习 → 复盘。
- Phase 1 面向 18 岁以上成人，使用规则化学习，不启用生成式 AI、AI 评分和 RTC。
- Phase 2 才开放 AI，Phase 3 完成专项合规后才开放未成年人和 K12。后续阶段的功能不得进入默认路由。
- “迭代 2”指第二轮重设计，不是产品 Phase 2。

## 2. 技术栈

### 2.1 前端

| 项目 | 用途 | 技术 |
|---|---|---|
| `apps/mobile` | 移动 H5、iOS、Android、iPad，小程序由它条件编译 | uni-app（Vue 3） |
| `apps/learner-web` | PC 与平板浏览器、PWA | Vue 3 |
| `apps/admin-web` | 教研、审核、运营、客服 | Vue 3 + Element Plus |
| `apps/official-site` | 官网，不承载登录后的业务 | Nuxt |

- 只维护这四个项目，统一使用 TypeScript。共享契约、领域规则、Token 和文案，页面各自实现。
- 文案放在 `packages/i18n`，界面语言与学习内容语言分开。颜色、字号和间距取自 `packages/design-tokens`，不在页面里硬编码。
- 支持浅色、深色、跟随系统和高对比。状态不能只靠颜色表达。
- 动效须支持 Ultra / High / Medium / Performance 四级画质，低配设备降为 2D，用户能关闭。选型见[跨端与性能](docs/02-architecture/cross-platform-and-performance-adaptive.md)。
- 桌面优先用 PWA，需要原生壳时用 Tauri 2，不用 Electron。

### 2.2 后端

- 新服务使用 Java 25、Spring Boot 4.1、Spring Cloud Gateway、MySQL 8、Redis 7 和 Kafka，版本由统一清单锁定。服务划分见[微服务架构](docs/02-architecture/v2-microservices-architecture.md)。
- `services/core-api`（Java 17）只用于 v1 迁移和回滚，不加新业务。RabbitMQ 只给它用。
- 外部请求只走 `api-gateway`，它不写业务数据。唯一例外是账号密码，直接提交到 IAM 的 TLS 入口。
- `iam-service` 是唯一的 Token 签发方，签发短时 RS256 JWT。不接入 OIDC/OAuth、Keycloak 或第三方登录。改算法须先有 ADR。
- 每个领域服务都要自行验证令牌和权限，默认拒绝，策略或撤销状态异常时也拒绝。不信任客户端传来的角色、租户和 owner。成人资格由服务端判定。
- 密码用 Argon2id，不可用时用 cost 12 以上的 BCrypt。私钥只由 secret manager 或 KMS 注入。登录须有限流、失败锁定和审计。
- Web 的 Access Token 只放内存，Refresh Token 用 HttpOnly / Secure / SameSite Cookie。移动端用 Keychain 或 Keystore，不退回普通存储。
- Phase 2 的 AI 使用独立的 Python FastAPI 服务，客户端不直连模型供应商。实时语音优先用商业 RTC。

### 2.3 固定端口

- 端口以 `config/local-ports.json` 为准，服务只绑定 `127.0.0.1`。启动前运行 `pnpm ports:check`。
- 端口被占用时停止并报告占用进程，不自动换端口。
- 新增或修改端口须同步 `.env.example`、启动脚本、Docker 映射和[端口说明](docs/02-architecture/local-development-port-allocation.md)。

## 3. 开发规则

1. **契约先行。** 接口和事件先改 `packages/contracts/`，再生成 Java 和 TypeScript 类型，不手写 `any`。内部 REST 用 `/internal/v1`。
2. **数据归属。** 每个服务有自己的 schema、迁移、Redis 前缀和写权限。不跨服务联表、写表或共用 ORM 实体。
   - `content-service`：内容、题目、答案规则。
   - `assessment-service`：作答、判分、测评报告。
   - `learning-service`：计划、复习排程、进度、掌握度。
3. **权限与错误。** 401 和 403 如实显示，不伪装成空列表。租户由服务端派生。
4. **架构变更。** 新增基础设施、关键技术或改变服务边界，先写 [ADR](docs/10-decisions/README.md)。迁移先兼容，再切换，最后删除。
5. **可靠性。** 写请求带幂等键。跨服务事件走 Outbox + Kafka，带 eventId、traceId 和 schemaVersion，消费者能去重、重试、进死信和回放。用 Saga 和补偿，不用分布式事务。
6. **AI（Phase 2）。** 须有 `prompt_version`、输入输出 Schema、超时降级、内容双审和留痕。流式文字增量渲染，不触发整页重排。

## 4. 完成标准

1. 需求和用例已对齐，契约、迁移和跨端类型已同步。
2. 相关单元和集成测试通过，关键流程有端到端测试。
3. 涉及界面时，检查响应式布局、文案回退、主题、对比度和画质降级，并对照 Figma 定稿。
4. 在当前提交上有接口、数据、事件和前端读回的证据。只有类型检查、构建、健康探针或页面演示，不算业务完成。
5. 权限、服务归属和可观测性有契约和运行证据。
6. 相关文档、CHANGELOG 和运行说明已更新。

历史签收只对当时的提交有效。代码或环境变化后，按影响范围重新验证。

## 5. 工作方式

1. 先说明改动范围和计划，再动手。
2. 小步修改，每步跑最小验证。不一次性大面积改动。
3. 保留工作树中未提交的文件和 stash。
4. 交付时说明改了什么、怎么验证、还有什么没做，并更新 STATUS。
