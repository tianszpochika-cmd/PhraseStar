# @englishflow/mobile (语学星统一 uni-app 学习端)

## 项目定位
- 采用 **Vue 3 + TypeScript + uni-app** 构建。
- **一套核心代码**编译输出至 **移动 H5、iOS App、Android App、iPad**；微信小程序作为 P1.5 条件编译目标。
- 本项目是移动 H5、移动 App 与 iPad 的唯一学习端业务项目；PC Web 学习工作台归属 `apps/learner-web`。
- Phase 1 使用平台自有 IAM 账号密码和规则化学习闭环，不启用生成式 AI；支付仅保留 provider、验签、退款与对账沙盒，生产支付和自动续费默认关闭，须通过发布 Gate 后才能开启。
- 原生后台音频、锁屏控制和离线数据包尚未实现。当前自带的原生插件只有安全存储。

## 目录结构
- `src/pages/`: 移动端核心页面（首页打卡、规则化学习流、个人中心）
- `src/uni_modules/`: uni-app 插件，目前只有 `yx-secure-storage`
- `src/stores/`: 移动端本地持久化与学习状态

## 样式与手势
- 风格是纯色背景加实色卡片，用阴影分层，不画边框。只有高对比主题保留边框。毛玻璃只用在底栏、弹层和顶部通知。
- 颜色和材质取自 `packages/design-tokens/src/mobile.ts` 的 `--ios-*`，共用样式在 `src/theme/base.scss` 和 `glass.scss`。
- 不要在 `src/uni.scss` 写样式。它会被复制进每个 `lang="scss"` 区块并盖过共用样式。
- 固定底栏用 `ios-bar`，圆形按钮用 `ios-round`，确认框用居中的 `ios-sheet`。
- 下拉刷新和再点标签回顶部用 `PageGestures`，页面还要在 `pages.json` 打开 `enablePullDownRefresh`。弹层打开时传 `paused`。刷新函数返回 `false` 表示没有连上，页面保留原内容。
- 左右滑用 `src/platform/touch.ts`，左滑操作用 `SwipeRow`。每个手势都要有能点的按钮。
- 标签栏用 `GlassTabBar`，加载用 `SkeletonScreen`，返回和标题用 `MobilePageHeader`（整行，不浮动），左右翻页跟手用 `SlideFx`。
- 操作结果和错误用 `src/platform/notice.ts` 的 `notify` 或 `useNotice`，由 `TopNotice` 在顶部显示。字段校验、整页加载失败和带重试按钮的内容留在页面里。
- 底部有四个标签：学习、练习、课程、我的。“成长”的内容在“我的”，旧地址 `/pages/growth/growth` 会转过去。切换标签时只有 `.tab-body` 里的内容滑动。
- 不用震动反馈。
- 页面顶部间距用 `--ios-top`，底部用 `--ios-bottom`，不要直接写 `env(safe-area-inset-*)`。
- 组件要知道页面显示、隐藏或下拉刷新时，用 `src/platform/page-show.ts`，不要用 uni 的 `onShow`。H5 只通知页面，不通知组件。
- App 换页前由 `app-page-theme.ts` 等新页面画好再显示，避免闪白。
- `onShow` 要传新的函数，例如 `onShow(() => sync())`。直接传共用函数，第一个页面关闭后就不再执行。

## 装饰与分类

`tests/star-design.test.mjs` 会检查这些规则。

- 功能的颜色、图标和插画只在 `src/theme/spots.ts` 定义，名称只在 `packages/i18n/src/mobile-resources/subjects.ts` 定义。单词紫、语法蓝、阅读绿、单词复习橙、错题本粉、学习报告金，还没开放的功能用灰色。
- 四个标签页只用两种版块：开头一张 `star-hero` 主卡片，下面是 `star-list` 列表。列表与页面同宽，一行一个入口，行用 `StarRow`，课程用 `CourseRow`。不做图标网格，不做左右滑动的卡片，也不在同一页混用几种行。
- 插画用 `StarArt`，页面顶部的星轨由 `MobilePageHeader` 的 `tone` 决定，进度圆环用 `OrbitRing`，答对时用 `StarBurst`。
- 样式在 `src/theme/stars.scss`。平板上较长的列表加 `star-list--long`，分成两列。
- 星星闪烁只用在页面的大插画上。SVG 里的动画每帧都要重画，小图也闪时，iPhone 上滚动会从 60 帧降到 42 帧。
- 插画对读屏隐藏，旁边必须有文字。对错和完成除了颜色，还要有图标。
- 高对比主题只留线条；减弱动态效果时全部静止；低画质时暂停循环动画。

## 操作要一步到位

`tests/one-step-actions.test.mjs` 会检查前四条。

- 点一下就到目的地或直接执行。不用系统菜单、长按菜单、“更多”菜单，也不用从底部弹出的选择框。
- 选项不多时全部摆在页面上，用分段按钮或胶囊按钮，不用滚轮。时间用前后箭头，每次 30 分钟。
- 只有难以撤回的动作才再问一次：退出登录、退出设备、撤回同意、公开或停止分享、离开时有未提交的答案、重新定级。注销账号要输入密码。只问一次，确认框在屏幕中间。
- 确认框里不再打开别的弹层。新增确认框要先改上面这个测试里的名单，并写明原因。
- 设置点了就生效并自动保存，不再要求按“保存”。保存失败时在原处显示原因和重试按钮。
- 不要做内容与卡片相同的“详情”，也不要在两步之间加只有一个按钮的中间页。
- 手势只是可见按钮的另一种操作方式。

## 自有 JWT 认证边界

- uni-app 的账号密码登录、会话恢复、刷新、登出、设备撤销和成人 Gate 统一经 Gateway/IAM 适配器；不存在浏览器认证回调。
- Access Token 只保存在进程内存；iOS/Android/iPad 原生端的 Refresh Token 只能写入 Keychain/Keystore 等平台安全存储，安全存储不可用或写入失败时拒绝建立可刷新会话，不降级到普通 storage。
- H5 通过 HttpOnly、Secure、SameSite Refresh Cookie 恢复会话；H5 不读取或持久化 Refresh Token。
- JWKS、issuer、audience、RS256、token type 和权限声明由 IAM 签发、Gateway 与每个领域服务独立验证；真机/小程序仍需按设备矩阵取得运行证据。
- `android/` 和 `ios/` 为原生工程预留目录。原生包与设备验收另行记录。

## B0 本地验证
- H5 固定端口：`18183`；启动前执行根目录 `pnpm ports:check`。
- H5 开发：`pnpm --filter @englishflow/mobile dev:h5`；构建：`pnpm --filter @englishflow/mobile build:h5`。
- App 资源构建运行 `pnpm --filter @englishflow/mobile build:app`。在 `dist/build/app` 核对 `manifest.json`、`app-service.js` 与页面资源。APK／IPA 由原生宿主另行打包。[B86 构建回执](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B86-APP-PLUS-COMPILER.md)
- App 的逻辑层没有浏览器的 `URL`、`TextEncoder` 和 `crypto.subtle`，由 `src/platform/app-runtime.ts` 补上，只在 App 构建中加载。每个页面是独立的 WebView，主题由 `src/platform/app-page-theme.ts` 逐页设置。
- App 构建要设 `VITE_PUBLIC_SITE_ORIGIN`（协议和隐私政策）和 `VITE_SHARE_PAGE_ORIGIN`（报告分享的 H5 地址）。没有设置时，对应入口会提示打不开。
- App 会话存储通过 UTS 接入 iOS Keychain 和 Android Keystore（API 23 起），已有宿主注入优先。构建输出原生桥接源码。独立 iOS 模拟器宿主通过 Keychain 读写，iPhone 真机读写已于 2026-12-25 验证，正式安装宿主和 Android 系统读写继续验收。[B98 模拟器回执](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B98-IOS-SIMULATOR-KEYCHAIN.md)
- TypeScript 检查：`pnpm exec tsc --noEmit -p apps/mobile/tsconfig.json`。
- 移动端源码测试可用 `node scripts/dev/run-node-tests.mjs apps/mobile/tests` 运行。
- DCloud 版本以本项目 `package.json` 与仓库锁文件为准；`src/compat/vue.ts` 兼容运行时导出差异，H5 的 `src/compat/page-lifecycle.ts` 补齐官方页面初始化调用，保证 `onLoad` 参数和 `onShow` 数据加载执行。业务页面接入前不得移除兼容层。

## 官网风格移动端 UI（2026-09-22，历史基线）

界面以[设计定稿基线](../../docs/06-design/design-baseline-2026-12-24.md)的移动端 R5 为准，实现与自测见 [R5 记录](../../docs/takeover/r5-20261212/README.md)。`artifacts/mobile-experience-2026-09-22/` 是更早一轮的截图，不代表当前提交。

## 当前 H5 体验入口（mobile-experience.e2e.mjs）

`apps/mobile/tests/mobile-experience.e2e.mjs` 是当前 H5 的可运行入口，以构建产物为运行对象、读取 `src/pages.json` 的路由清单，不启动服务器、监听端口或访问真实网络：

- 匿名阶段读取 `src/pages.json` 的官方 35 条路由：公开页必须停留在原路由；受保护页必须回到登录并保留精确 `returnTo`。要求零私密请求、零意外请求、零页面异常。
- 合成登录后的封闭练习阶段覆盖 `b11-listening`、`b11-speaking`、`b3-writing`，在 light/390、dark/390、high-contrast/320 三个代表性主题/视口组合下校验实际封闭文案、两个真实替代入口，以及键盘可操作的“回到可用学习”精确跳转 `#/pages/today/today`；不触发播放、录音、麦克风权限或业务写入。
- 所有页面资源和合成 IAM/Gateway 响应均由 Playwright `route.fulfill` 离线提供；`result.json` 默认写入 `os.tmpdir()` 下每次运行唯一的目录，可用 `MOBILE_E2E_OUTPUT` 指定。

前置条件与命令：

```bash
pnpm --filter @englishflow/mobile build:h5
node apps/mobile/tests/mobile-experience.e2e.mjs

# 可选：使用已有的绝对路径 H5 产物（不启动服务）
MOBILE_E2E_ARTIFACT=/absolute/path/to/h5 node apps/mobile/tests/mobile-experience.e2e.mjs
```

默认产物目录为 `apps/mobile/dist/build/h5`；未构建且未设置 `MOBILE_E2E_ARTIFACT` 时入口会直接报错，不会回退到开发服务器。Playwright 通过仓库 workspace 依赖解析，无需全局安装。

登录、注册、找回密码与逐页交互仍由独立套件承担，不在本入口范围内：`tests/ui-login.e2e.cjs`、`tests/ui-register.e2e.cjs`、`tests/ui-reset.e2e.cjs`，以及 `tests/ui-home.e2e.cjs`、`tests/ui-today.e2e.cjs`、`tests/ui-vocabulary.e2e.cjs`、`tests/ui-grammar.e2e.cjs`、`tests/ui-onboarding.e2e.cjs`、`tests/ui-forbidden.e2e.cjs` 等详细 UI 套件。封闭页结构还有 `tests/b11-listening-closed.test.mjs`、`tests/b11-speaking-closed.test.mjs`、`tests/b3-writing.test.mjs` 和 `tests/mobile-closed-practice-notice.test.mjs` 的静态/单元覆盖。

## B10-FE-005 / B10-FE-006 移动端切片

- `src/api/b10.ts` 只使用 Gateway 相对路径，分别接入 content、learning 和 assessment seam；UI `locale` 通过 `Accept-Language` 传递，内容语言只通过 `contentLocale` 查询参数传递。
- `src/stores/b10-learning.ts` 持有 SRS 排程、复习待同步队列、练习会话、断点、错题和报告的本地恢复状态；同一卡片不会因重复点击重复推进，待同步不冒充已结算。
- `b2-vocabulary`、`b2-practice`、`b3-reading`、`b3-grammar`、`b3-writing` 已切换到 B10 API seam；`b10-report` 提供错题原因、订正入口和报告证据。
- `B10ExerciseCard` 只提交受支持的用户答案结构，不发送 `correctAnswer`、答案标志或客户端分数；规则反馈显式标注 Phase 1 不使用 AI 评分。
- 所有页面覆盖 loading/empty/error/offline/forbidden/stale/recovery 入口；Performance 档保留答题功能并将句法图降级为线性结构。主题切换与内容语言切换通过 app 内 B10 foundation 适配，不新增 miniapp 业务项目。

验证：

```powershell
pnpm --dir apps/mobile test:b10
pnpm --dir apps/mobile exec tsc --noEmit -p tsconfig.json
pnpm --dir apps/mobile build:h5
```

## B11 FE-003 / FE-004 / FE-006 mobile slice

- `src/pages/b11-listening/b11-listening.vue` covers authorized playback, speed, A-B loop, Language Clips, subtitle timeline, dictation and server-confirmed progress.
- `src/pages/b11-reading/b11-reading.vue` covers version-bound graded reading, block progress, comprehension synchronization and offline recovery.
- `src/pages/b11-speaking/b11-speaking.vue` covers explicit microphone permission, phonetics, shadowing, local playback/retake, SHA-256 lifecycle and self-rating. Phase 1 does not use ASR, AI scoring or a digital human.
- `src/platform/b11-offline.ts` deduplicates by `clientEventId`, preserves a cursor, records version conflicts, protects local storage limits and never persists forbidden media payload fields.
- `src/stores/b11-learning.ts` wires the four performance levels, manual motion disable and network/storage downgrade. Local recording state only contains an opaque secure path plus hash/metadata; server mutations send metadata, never recording bytes.

Validation:

```powershell
pnpm --dir apps/mobile test:b11
pnpm --dir apps/mobile exec tsc --noEmit -p tsconfig.json
pnpm --dir apps/mobile build:h5
```

## 三端统一交付
