# CloudStudy 接手入口

2026-12-13　[第四步 B 修复与复验](docs/takeover/QA4B-20261213.md)　候选 `R5-cd6895f50a63` 的注册幂等、工单分页、模拟跨日、人工恢复及设备退出通过独立定向复核，接纳到 dev。第四步 C 和人工验收尚未启动。自然跨日与 T43 的其余事件范围待验证。

2026-12-13　[第四步 A 修复与复验](docs/takeover/QA4A-20261213.md)　候选 `R5-dc4fa0ee42c5` 完成会话、分享、内容下架和计划相关定向复验，隔离副本单题事件链路通过，其他消息类型与历史积压未处理。

2026-12-13　[第三步业务测试](docs/takeover/QA3-20261213.md)　R5 通过第二步定向准入。本轮 90 个场景，62 通过、10 失败、6 阻塞、12 未测。归并为 9 条问题。此处保留首轮结果，后续复验见第四步 A、B。

2026-12-12　[第二步 UX-01 至 14 复验](docs/takeover/r5-20261212/UX复验.md)　`R5-ebda2634be18` 通过第二步定向复核，作为第三步测试起点。

2026-12-12　四端开发从 [R5 工作区候选及逐页对照](docs/takeover/r5-20261212/README.md) 接续。原 dev 提交与 R5 工作区需分开复验，当前未推送，等待项目规划复核。

2026-12-12　当前入口为[项目状态](docs/STATUS.md)及[人工验收准备清单](docs/takeover/DEV-TO-UAT-20261212.md)。四端、服务端、契约与迁移已纳入代码基线 `692e125c`。先核对远端待测版本和对应 CI，再准备隔离环境。下方记录保留当时的版本和证据范围。

2026-11-08 第二次恢复已收口：B158—B160 已推送 dev；候选与 184 份恢复记录已远程归档。额度读取连续失败后恢复时剩余 12%，低于 20% 预留线，已停止本轮作业。 [Latest handoff](docs/takeover/mobile-figma-20261103/RESERVE-CLOSE-20261108-2.md)

2026-11-08 第二次恢复：Grok CLI 从 dev 310a7d01 继续，保留 Codex 20%。[当前恢复与作业](docs/takeover/mobile-figma-20261103/RESUME-20261108-2.md)。下方收口记录作为历史保留。

2026-11-08：本轮已按 Codex 20% 预留收口，B153—B157 与未验候选、真实失败及跨电脑恢复见[最新停点](docs/takeover/mobile-figma-20261103/RESERVE-CLOSE-20261108.md)。后续从 dev 和归档差量继续，逐页签收保持待验。

> 更新：2026-11-08。当前状态只看 [docs/STATUS.md](docs/STATUS.md)；本页只给接手顺序。

1. 迭代 2 和移动端 Figma 改造统一从 `dev` 接手，接手时与 `origin/dev` 对比。保留当前工作树的未提交文件和 stash。常设分支为 `dev` 和 `master`，项目续作以 `dev` 为准。 [分支清理记录](docs/takeover/mobile-figma-20261103/cross-machine-20261106/BRANCH-RETIREMENT.json)
2. 读 [STATUS](docs/STATUS.md)：分支、R1（115/115 已签收）、移动端 UI 规格、MB 页面状态和部署版本。
3. 按任务读：[迭代 2 进度页](docs/06-design/v2-980plus/redesign/CURRENT-PROGRESS.md)、[R1 计划](docs/06-design/v2-980plus/redesign/dev-plan-R1.md)、[CARD-LEDGER](docs/takeover/CARD-LEDGER.md)、[UI-PAGE-AUDIT](docs/takeover/UI-PAGE-AUDIT-20261013.md)、[文档中心](docs/README.md)、[AGENTS](AGENTS.md)。
4. Figma Web 学员端继续任务先读[业务覆盖与恢复入口](docs/06-design/v2-980plus/redesign/figma-web-learner/README.md)。先核对原型计时校准和实际停点，再处理未执行批；已成功主体禁止重复创建，单条浏览器样例不代替全量签收。

5. 本轮移动端改造先读[监督账](docs/takeover/mobile-figma-20261103/README.md)，核对监督账中的工作树、唯一写者、18183 租约和实际 CLI 检查点（供应商周额度以实际停机回执为准，Codex 五小时窗口遵守 20% 预留）；旧页面签收不自动继承到新候选。

App 构建使用同版 App-Plus 与 UTS 工具链。B92 已核对 33 条路由和原生安全存储桥接源码。B98 的 iOS Keychain 与 B101 的 Android Keystore 均通过独立模拟器写入、跨启动读回和删除。DCloud 正式宿主、实机与读屏继续验收。 [iOS B98](docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B98-IOS-SIMULATOR-KEYCHAIN.md) · [Android B101](docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B101-ANDROID-SIMULATOR-KEYSTORE.md)

过期交接记录已从当前工作树清理；需要追溯时可查阅 Git 历史。签收账和验收证据保留在原位置。

## 移动端跨电脑接手（2026-11-06）

移动端已于 2026-11-07 按用户要求恢复。此前暂停快照保留。从 `origin/dev` 取回已审核源码和交接。已审核证据停在 `230d19ec`（B146），33 条路由进入本地 UI 候选，逐页均为 `TRACE_PENDING`。 [暂停交接](docs/takeover/mobile-figma-20261103/PAUSE-20261106.md) · [逐页追溯](docs/takeover/mobile-figma-20261103/ROUTE-TRACE-CURRENT.md)

待复核的 61 份工作树快照与冻结探针通过标签 `archive/cloudstudy-20261106` 保存。清单按候选列出原基线、快照提交和文件指纹。 [跨机快照清单](docs/takeover/mobile-figma-20261103/cross-machine-20261106/README.md)

本次已收到用户恢复指令，首轮任务与接续停点见[恢复记录](docs/takeover/mobile-figma-20261103/RESUME-20261107.md)。优先核对书架 H5、设备批量退出、定级同键重试、阅读反馈和成长世界 H5。产品决策、真实服务、原生和部署待办在暂停交接中按验收范围分列。

## Codex 额度预留收口（2026-11-07）

用户确认预留 Codex 五小时额度 20%。本轮已保存作业停点并释放临时服务。已审核成果、未验候选及恢复顺序见[本次收口](docs/takeover/mobile-figma-20261103/RESERVE-CLOSE-20261107.md)。开发继续优先使用 Grok CLI，Root 负责分发与审核。

## 当前恢复（2026-11-08）

用户已恢复推进，优先 Grok CLI，继续保留 Codex 20%。从[本轮恢复记录](docs/takeover/mobile-figma-20261103/RESUME-20261108.md)接续已保存候选，核对唯一写者和固定端口租约。
