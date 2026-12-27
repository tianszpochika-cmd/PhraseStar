# 语学星 R5 首次体验 · 第 2 步实现与自测

2026-12-12　[第二步 UX-01 至 14 复验](UX复验.md)　`R5-ebda2634be18` 已更新到独立 R5 环境，完成针对性自测，待项目规划独立复核。 下文保留首次交付时的状态。涉及回执保存、变式题、阅读关联、分享范围及发布差异的旧限制以新记录为准。

2026-12-12，基于 dev `ddabedddbaffb1b943e28175b20573dd48b29587` 的本地工作区候选 `R5-ef0e2a2cbc3b`。已实现四端业务页面与状态复用，待项目规划独立复核。此编号为候选内容摘要，未产生 Git 提交。基线的 CI 记录只适用于原提交。

## 对照方法

以设计交付的「R5 · 首次体验」区块、走查说明、离线交互稿、原始品牌素材和交互去向为依据。保留原 Logo 和主色 `#5937D1`。每个 CSV 一行对应一个设计状态。相同业务页面复用组件，由权限、实际记录、网络及当前操作决定状态。第 9 列给出可对照的同路径样例，不表示每一条都做过单独的浏览器或视觉验收。

| 端 | 设计状态 | 交互区域 | 逐页表 | 设计位置 |
| --- | ---: | ---: | --- | --- |
| 官网 | 159 | 1,269 | [官网](official.csv) | [定位 R5](https://www.figma.com/design/UdONc7ziqIJAiUDSQRyDG2/语学星｜官方网站-UIUX-v1?node-id=411-7622) |
| 移动学习 | 242 | 1,027 | [H5 与 uni-app](mobile.csv) | [定位 R5](https://www.figma.com/design/UpcXTamTjwrb5OQg9WJiFu/语学星｜移动端-UIUX-v1?node-id=486-12319) |
| Web 学习 | 227 | 929 | [学习 Web](web.csv) | [定位 R5](https://www.figma.com/design/cbUQgN4Kdd3GrYeDVfF7sk/PhraseStar｜语学星-·-Web-学习端-UIUX-v1?node-id=590-26) |
| 平台管理 | 242 | 2,711 | [管理后台](admin.csv) | [定位 R5](https://www.figma.com/design/6MFznMfdS9RvkmZ1GCateA/PhraseStar｜语学星-·-平台管理端-UIUX-v1?node-id=1135-108) |
| 合计 | 870 | 5,936 | 按设计画面计数 | 业务验收按实际链路记录 |

四份本地 fig 均通过归档完整性检查。交互数据按系统、序号、标题和区域数逐项对照。证据目录保留 `design.json`、`交互去向对照.csv`、主流程 JSON、路由巡检记录和截图。没有将设计画面、演示账号、固定成绩或模拟权限作为运行数据。

## 业务实现

- 官网首页直接试学。错选能改、正确后可换句，六类课程方向分别有解释。目标页选择 5、15、30、45 分钟并跳转真实登录或注册。学习端只接受单个合法时长建议，已保存目标优先。资格、协议和目标提交均留在学习端。设备、在售方案、帮助与合规沿用现有公开能力。
- 学员 Web 和移动端通过各自的 StudyDesk、StudyEntry 连接学习首页、今日、书架和练习。学习服务提供正式任务与数量。内容服务提供有权的首词、阅读材料、词组和练习版本。测评服务接受按题提交并判分。客户端按原题保留首次结果，主动重练使用独立的 REVIEW 作答。网络未确认时保留原请求标识，重试不产生第二份同一回执。
- 文章依用户、文章和内容版本记住段落、字号、译文及释义显示。答案、回练和未确认请求保存在当前学习会话内，回查原文可回到对应题目。日报、周报签发与撤销前均可取消，访客读取服务端分享状态。H5 针对明确标识为旧自评、无待同步条目的批次隐藏无关警告，真实无权、离线和内容失效继续展示。
- 后台读取最新稿件与服务端允许的动作。编辑、初审、终审、发布、同步、下架按角色和状态分开。内容变更前可预览、放大、对照改动或取消。发布必须核对范围。待办可按权限筛选，排期绑定对应的批准版本，重新进入工作台会读回排期。恢复申请提交需确认，原申请可以按单号查询，申请人与复核人的权限分别验证。显示的质量摘要保持历史证据说明。

### 契约和数据归属

1. Content 在现有 `GET /api/v1/admin/content-commands` 新增 `kind=RELEASE` 查询，使用 `B9ReleaseWorkspaceItem`，版本摘要补充可选的 `stateVersion`。队列按内容编码分页，服务端按当前身份和审核阶段确定允许动作。预览不泄露审核签名。
2. Workflow 新增 `GET /api/v1/admin/recovery/recoveries/{recoveryId}`。Gateway 只增加这一条读取映射。Workflow 验证平台租户和读取权限，限定申请人本人或有复核权限的人员。对不可见的单号不返回原因与执行详情。
3. OpenAPI 片段、合并稿和 TypeScript 生成物同步。兼容检查保留原 ddabeddd 的语义校验，逐项限定 R5 增量，使用独立新摘要并追加篡改拒绝用例。无新数据库迁移、事件类型、外部服务或监听端口。本机预览使用原注册的四个 preview 端口，并增加 TLS 保护。
4. 教研内容由 Content 持有。预览种子通过独立测试身份建稿、审核和发布。首词使用发布编码前缀 `first-word.` 的微型文章，首段是词，次段是例句。阅读词组由同编码加 `.phrases` 的已发布词汇内容提供。题干和答案规则由内容及测评服务持有。无可用来源时保留不可用状态。

## 验证与证据

| 范围 | 实测结果 | 证据文件 |
| --- | --- | --- |
| 契约、类型和构建 | 合并、验证、生成一致性、网关路由检查均通过。四端均完成类型检查和构建 | validation.txt、logs/final-* |
| 自动回归 | 四应用 1,057/1,057，R5 新增 8/8，P1R 1,502/1,502。后端三个模块合计 546 项，527 通过、19 跳过、0 失败 | logs/final-all-r5.log、logs/final-r5.log、logs/p1r-current.log、logs/content-package.log、logs/recovery2.log |
| 官网 | 1440 与 390 两种宽度实点错选、改选、换题、四档时长、六类预览。真实 30 分钟注册、成人确认、三项同意、十题定级后有有效计划 | official.json、enroll.json、web-handoff-30.png |
| 双端学习 | 真实首词判分、答错改选、暂离、提示、浏览器断网、原请求恢复、三题复盘、单题回练、原文与释义、两题理解、读完回访均跑通。Web 完成一项今日任务后重复提交，H5 仍只增加一项 | round.json、tasks.json、entries.json、counts-before.txt、counts-after.txt |
| 分享 | Web 与 H5 分别完成日报和周报的预览、取消、签发、匿名查看、取消撤销、确认撤销与访客失效回查 | sharing.json |
| 后台 | 五角色实测权限、预览与取消。单独建稿后初审、终审、发布、目录同步，学员可见。排期创建 202，工作台回读成功。恢复请求 201，本人及复核人查到 200，无权限角色 403。包含治理、质量、退出和状态筛选 | admin-check.json、release-path.json、admin-actions.json、extra.json、admin-schedule-return.png |
| 入口与隔离 | 21 个容器，15 个 Java 服务健康。四个独立 HTTPS 入口返回 R5 响应头，第 1 步原环境 24 个容器在运行，原备份摘要和挂载未变 | version.json、backend.txt、runtime.txt、launch.json |

首轮回归曾发现旧接口身份限流、H5 默认旧题包 410、网关有限路由清单和原有测试依赖不匹配。复测采用真实应用内导航，保留限流；练习入口改为先选内容，有历史会话时继续恢复。网关及契约检查按精确差量更新。运行时扫描覆盖学习端和多个管理角色共 42 个路由与角色组合，另对官网及新入口单列测试。

### R1 与需求追溯

| 场景 | 范围及 owner | 业务映射 |
| --- | --- | --- |
| 公开试学与账号 | R1-001 至 017，FEAT-USR-001、003，PRD-ATOM-1044、1048，V2-980-0359、0361、0366、0369，ARCH-GW-001、ARCH-IAM-001。IAM、Learner | ACT-P1-VISITOR、LEARNER，JNY-P1-01 至 03，PAGE-P1-OFFICIAL-COURSES、AUTH-LOGIN，INT-P1-001 至 003，E2E-P1-PUBLIC-ENTRY、AUTH-LIFECYCLE、ADULT-CONSENT |
| 学习与报告 | R1-018 至 069，FEAT-ASM-001、004，PRD-ATOM-0495，V2-980-0215、0218、0256，ARCH-DATA-001。Content、Assessment、Learning | JNY-P1-04 至 09，PAGE-P1-VOCAB、COURSE-SHELF，RULE-P1-PLACEMENT、DAILY-PLAN、SRS、REPORT，INT-P1-004 至 007，E2E-P1-TODAY-SESSION、SRS |
| 后台治理 | R1-070 至 115，FEAT-ADM-005，PRD-ATOM-1531，V2-980-0497、0517，ARCH-IAM-002、ARCH-OBS-001。Content、IAM、Admin Ops、Workflow | ACT-P1-CONTENT-EDITOR、REVIEWER-L1、REVIEWER-L2、RELEASE-OPERATOR，JNY-P1-13、14，PAGE-P1-ADMIN-CONTENT、ADMIN-REVIEW、ADMIN-AUDIT，INT-P1-005、017，E2E-P1-CONTENT-PUBLISH、RECOVERY |

### 范围限制

- 尚未完成原生设备、全部主题与画质组合、读屏或逐帧像素对照。四端截图代表实际验证的路径。姓名、题面、数量、空态及可操作范围均可与原型不同。
- 段落和阅读辅助设置保存在本机，跨端正式任务和报告来自服务端。首课与复盘的本轮选择及回练结果在内存中，不承诺关页后继续未确认请求。练习题由当前有权题库提供。遇到答错时可重新做当前题，同类变式仍依赖错题本已有关系。未绕过测评判分。
- 旧练习包下线时只允许查看不可用说明和切换入口。原型中的指定示例账号、强制断网按钮和写死的数据没有进入产品。测试副本内未到期的排期未执行，恢复申请仅到独立复核待处理，未实际执行补偿。
- 只做第 2 步及自身验证，未启动后续验收、远端推送和生产发布。正式发布门禁及独立签收继续保留。
