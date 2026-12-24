# 项目上下文

> 进度和线上地址只看[项目状态](../../docs/STATUS.md)，开发规则看 [AGENTS](../../AGENTS.md)。

- 产品名：语学星（英文名 / 研发代号：PhraseStar）
- 公司主体：深圳云澜深境科技有限公司
- 市场：中国大陆
- Phase 1 用户：18 岁以上成人、大学生、职场前用户
- 首发范围：词汇、语法、阅读和复习，见 [mvp-scope](../../requirements/mvp-scope.md)
- Phase 1 平台：Web/H5 优先，iOS/Android 包体随后，小程序 P1.5
- 前端：Vue 3 + TypeScript + uni-app；后台 Vue 3 + Element Plus
- 后端：Java 25 + Spring Boot 4.1 + Gateway/IAM/RBAC 微服务；Java 17 + Spring Boot 3 core-api 仅为 v1 迁移兼容/回滚边界
- 数据：MySQL 8.x + Redis 7.x + OSS/CDN
- Phase 2 AI：Python 3.11 + FastAPI + LiteLLM/LangGraph，独立于 Core API
- 实时语音：Phase 2 优先商业 RTC；自建 LiveKit 需新增 ADR
- 核心学习闭环：目标 -> 课程 -> 练习 -> 规则/AI反馈 -> 复习 -> 报告
- Phase 3：仅在资质、版权、未成年人保护和专项合规通过后进入 K12/高中
- 文档语言：简体中文
- 代码语言：英文

## 文档规则

需求事实源：requirements/product-requirements.md。
技术事实源：[AGENTS](../../AGENTS.md)、docs/02-architecture/ 与有效 ADR（尤其 0009/0010/0012/0013/0014）；本分支执行入口见上方项目状态页，原 P1R 只作追溯与冻结门禁。
历史路线不参与开发，旧展示材料已移除或不再作为参考。
