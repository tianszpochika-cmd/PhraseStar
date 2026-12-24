# @englishflow/learner-web (语学星学员端 Web)

## 项目定位
- 采用 **Vue 3 + Vite + Pinia + TypeScript** 构建。
- **Web 工作台设计**：面向 PC 桌面大屏与平板浏览器，支持双栏/三栏工作台和触控适配。PWA 还不能安装：清单里没有图标，离线也打不开（T88）。
- 移动 H5 业务页面归属 `apps/mobile`；本项目不再复制一套移动 H5 页面。
- 学习者免安装即可在浏览器中完成今日学习流、单词记忆、语法练习、阅读和复习。听力、口语、写作首发未开放，旧地址会转到说明页（[ADR-0032](../../docs/10-decisions/0032-first-release-scope.md)）。

## 2026-09-22 官网风格 UI 改造

界面以[设计定稿基线](../../docs/06-design/design-baseline-2026-12-24.md)的学习 Web R5 为准，实现与自测见 [R5 记录](../../docs/takeover/r5-20261212/README.md)。

- 正常入口：`http://127.0.0.1:18180/`，保留真实 IAM 登录与成人确认。
- 查看效果：`http://127.0.0.1:18180/design-review.html?theme=dark#/home`；省略 theme 参数默认浅色。
- 从仓库根目录运行 `pnpm --filter @englishflow/learner-web dev`，固定 18180。
- 设计预览只在开发环境开放，使用相同页面和合成数据；不保存真实学习记录，不包含在生产构建中。预览不可作为后端业务验收证据。
- 本次新增按钮调用、预览网络/存储隔离与生产入口边界测试：`node --test apps/learner-web/tests/experience-regressions.test.mjs`。

## 目录结构
- `src/api/`: 封装经 api-gateway `/api/v1` 边界的请求客户端；`core-api` 只作为迁移兼容目标，不是新业务入口
- `src/components/`: 页面共用的 `.vue` 组件，单层存放，没有子目录
- `src/layouts/`: 响应式多栏布局（PC 宽屏适配 vs 手机端底部 Tab 栏）
- `src/pages/`: 学习看板、核心学习室、艾宾浩斯复习流、错题集、个人中心
- `src/stores/`: 状态管理（当前学习进度、播放器状态、会话 Token）

## B10 Learning / Assessment 前端切片

- `src/api/b10.ts` 是本 app 的 B10 Gateway 相对路径 seam：学习/SRS/进度/报告走 learning owner，练习提交与规则反馈走 assessment owner，词汇、阅读、语法和写作题面走 content owner；客户端不接收或保存答案规则正文。
- `src/domain/b10.ts` 只建模题面、内容版本、服务端反馈码和报告快照；`src/stores/b10.ts` 统一处理服务端状态、403、内容版本失效、离线队列、断点、草稿恢复、幂等提交和 Performance 降级。
- B10 页面覆盖 `/vocabulary`、`/practice`、`/reports/weakness`、`/reader`、`/grammar`。`/writing/practice` 首发未开放。UI `locale` 与学习内容 `contentLocale` 通过共享 i18n 独立传递，页面只消费 design-token 语义变量。
- `tests/b10-boundaries.test.mjs` 是不依赖后端运行态的最小静态边界测试。

## 本地验证

```bash
pnpm typecheck
pnpm build
node --test tests/b10-boundaries.test.mjs
```

## B8 认证边界

- 登录、回调、刷新、登出、成人 Gate、权限快照和深链恢复通过 Gateway/IAM 适配器处理。
- 浏览器只把短时访问凭证放在受控会话上下文；Refresh credential 不写入普通 Web storage，权限和角色由服务端快照驱动。
- B8 使用平台 IAM 的账号密码登录和自有 RS256 JWT；Web Access Token 只在内存中存活，Refresh Token 只由 HttpOnly Cookie 承载，JWKS 由 IAM 发布。

## 三端统一交付
