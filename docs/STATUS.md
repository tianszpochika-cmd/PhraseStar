# 项目状态总览

2026-12-13　[第四步 B 修复与复验](takeover/QA4B-20261213.md)　候选 `R5-cd6895f50a63` 的注册幂等、工单分页、模拟跨日、人工恢复及设备退出通过独立定向复核，接纳到 dev。第四步 C 和人工验收尚未启动。自然跨日与 T43 的其余事件范围待验证。

2026-12-13　[第四步 A 修复与复验](takeover/QA4A-20261213.md)　候选 `R5-dc4fa0ee42c5` 完成会话、分享、内容下架和计划相关定向复验，隔离副本单题事件链路通过，其他消息类型与历史积压未处理。

2026-12-13　[第三步业务测试](takeover/QA3-20261213.md)　R5 通过第二步定向准入。本轮 90 个场景，62 通过、10 失败、6 阻塞、12 未测。归并为 9 条问题。此处保留首轮结果，后续复验见第四步 A、B。

2026-12-12　[第二步 UX-01 至 14 复验](takeover/r5-20261212/UX复验.md)　`R5-ebda2634be18` 通过第二步定向复核，作为第三步测试起点。

**2026-12-12　R5 第 2 步初版**　已完成四端首次体验的本机实现及针对性自测。候选 `R5-ef0e2a2cbc3b` 在 `29c7b244` 之上，尚未独立签收。范围、原型差异、测试跳过项和限制见 [R5 对照表](takeover/r5-20261212/README.md)。

**交测版本选择**　下方 `692e125c` 是首次整理的业务代码。随后补了共享练习文案的导入修复，`pnpm test` 多语言测试 12/12 通过。[首轮远端检查](https://github.com/tianszpochika-cmd/PhraseStar/actions/runs/48949531478) 发现 Linux 许可证清单、后台续期测试和依赖审计三处问题，后续提交已处理。交测时以包含这些修复、CI 全绿的完整 dev 提交为准。相关限制见[官网构建依赖决策](10-decisions/0031-dev-dependency-overrides.md)。

**2026-12-12　当前进度**　四端与服务端改动已纳入 dev 的代码基线 `692e125c`。隔离的 MySQL 8.4 已从空库迁移至 V16，分享签发和撤销两项并发用例通过。历史日志可按[归档索引](takeover/ARCHIVED-LOGS-20261212.md)追溯。远端检查按实际推送的提交查询 [dev 工作流](https://github.com/tianszpochika-cmd/PhraseStar/actions/workflows/ci.yml?query=branch%3Adev)。下一步在独立测试环境核对同一版本的学习与内容发布流程。人工验收、R3 全量界面落地和生产发布仍待完成。[验收准备与范围](takeover/DEV-TO-UAT-20261212.md)

2026-12-11 四端巡检发现的 IAM 限流误跳、后台刷新掉登录与权限错配、默认词包详情请求、H5 偏好恢复、官网状态断言均已在本机修复并复验。四端应用测试 `1,057/1,057`，`pnpm test:p1r` `1,499/1,499`。 [修复与浏览器复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md#四端巡检问题修复与复验)

2026-12-11 学员 Web 完成受保护阅读后，日报和周报均已纳入 Assessment 的真实作答。Web 与移动 H5 使用同一测试账号读回新学 8、复习 3，两端分别通过日报和周报的链接生成、匿名查看和撤销。 [双端学习报告及分享复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md#学员-web-与移动-h5-学习报告及分享复验)

2026-12-11 学员 Web 已用同一测试账号通过今日任务完成、服务端词汇评分和关联变式补救。3 条回执已落库，独立登录的移动 H5 读回相同完成数、复习评分和补救结果。 [Web 与 H5 同账号同步复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md#学员-web-与移动-h5-同账号同步复验)

2026-12-11 移动 H5 的今日任务完成写入、词汇服务端评分、错题关联变式作答均已在本机用同一测试账号跑通，3 条完成回执已逐条核对落库。日报和周报分享另有已通过的本机复验。 [移动 H5 三条链路复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md#移动-h5-今日任务词汇评分与错题补救复验) · [报告分享复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md#移动-h5-四条链路复验)

2026-12-11 移动 H5 首轮功能验收覆盖 33 个入口。注册到今日、语法错题及订正登记、受保护阅读作答、设置保存、设备退出与账号退出均有本机回执。已修复临时权限失败误跳、首页到期复习误报和错题旧投影兼容。今日任务完成写入、词汇评分、完整报告分享和原生设备继续按功能验收。 [移动端功能验收](takeover/LOCAL-FEATURE-AUDIT-20261211.md#移动端首轮功能验收)

2026-12-11 官网、学员 Web、移动端和管理后台的全量 Node 测试 1,054/1,054 通过，`pnpm test:p1r` 1,499/1,499 通过。补齐后台审计测试依赖和移动协议文档加载器，同时修复首次全量复跑发现的跨端协议源码比较。 [四端全量复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md#四端全量测试复验)

2026-12-11 学员 Web 全量 Node 测试 243/243 通过，`pnpm test:p1r` 1,499/1,499 通过。上轮 7 项失败已修复，涵盖跨端回归断言和移动错题本的空态、收录规则与补救文案。 [七项修复与复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md#学员-web-七项测试修复复验)

2026-12-11 学员 Web 协议复验：账号条款、隐私说明、成人学习资格使用三个独立发布版本，从 HTTPS 注册走到今日任务。三个版本及摘要逐条核对 IAM，均已授予。今日读回 3 项任务。 [本机功能盘点](takeover/LOCAL-FEATURE-AUDIT-20261211.md#学员-web-独立协议版本复验)

2026-12-11 本机复验：IAM 回环 HTTPS 和测试协议版本恢复。学员 Web 与 H5 分别完成注册、同意、目标、十题定级和今日任务读回，各 3 项任务。后台双审发布一篇合成课文，学员 Web 书架可见。官网匿名能力、原始提交的 11 项前端测试失败及逐页验收范围见[功能盘点与本机复验](takeover/LOCAL-FEATURE-AUDIT-20261211.md)。

2026-11-08 第二次恢复已收口：B158—B160 已推送 dev；候选与 184 份恢复记录已远程归档。额度读取连续失败后恢复时剩余 12%，低于 20% 预留线，已停止本轮作业。 [Latest handoff](takeover/mobile-figma-20261103/RESERVE-CLOSE-20261108-2.md)

2026-11-08 B160：修复许可证库存检查的可解释可选包缺失，并接入 CI 测试发现入口；独立 10/10 通过，Linux 与远程完整 CI 继续待验。 [B160](takeover/mobile-figma-20261103/reviews/INTEGRATION-B160-LICENSE-INVENTORY.md)

2026-11-08 B159：移动端 Vite 安全补丁及 ADR-0030 已审核；独立匿名 H5 75/75 通过，当前高危／严重均为 0，中低危和完整 CI 继续处理。 [B159](takeover/mobile-figma-20261103/reviews/INTEGRATION-B159-VITE-SECURITY.md)

> 文档整理：2026-11-03；官网候选与 Figma Web 学员端设计审查分别见下节，其余源码 UI 和部署状态沿用 2026-10-30 的记录，本次未重新核验运行环境。本页是仓库**唯一的当前状态总览**；具名候选的签收不能直接证明后续提交或其他环境已通过验收。细节以下面链接的签收账与审查原件为准。

<!-- 2026-11-05 mobile resume -->

2026-11-08 B158: ordinary practice preserves the last saved feedback on the finished surface; independent mobile tests 687/687 and typecheck passed. New H5 live proof remains pending. [Review](takeover/mobile-figma-20261103/reviews/INTEGRATION-B158-READING-FEEDBACK.md)

2026-11-08 第二次恢复：Grok 接续阅读反馈、退出、分页和 CI，继续保留 Codex 20%；33 路由仍为 TRACE_PENDING。[当前恢复](takeover/mobile-figma-20261103/RESUME-20261108-2.md)

2026-11-08，本轮已按 Codex 20% 预留约定收口暂停。B153—B157 已提交；未验候选、真实失败及 255 份恢复文件已远程归档。阅读保存后反馈缺失、新构建 Cookie 清除、分页返工及完整 CI 为后续重点，33 路由签收未变。 [续作与归档](takeover/mobile-figma-20261103/RESERVE-CLOSE-20261108.md)

2026-11-08，B157 完成网关操作清单和计划 ensure／replan 策略登记。独立复跑 123 项中 122 项通过，1 项既有契约投影失败保留；完整 CI 继续处理。 [B157](takeover/mobile-figma-20261103/reviews/INTEGRATION-B157-ROUTE-POLICIES.md)

2026-11-08，B156 将 H5 退出和当前会话撤销改走 IAM TLS，独立复跑移动测试 682/682、IAM Cookie 属性测试 3/3 通过。旧浏览器失败保留，新构建的真实 Cookie 清除待验。 [B156](takeover/mobile-figma-20261103/reviews/INTEGRATION-B156-H5-IAM-LOGOUT.md)

2026-11-08，B155 在冻结 B139 真实 H5 通过成长世界默认状态、五项读取和 11 张表零变化；当前资源释放已自动及独立确认。旧 B152 FAIL 保留，新依赖构建和正式签收另验。 [B155](takeover/mobile-figma-20261103/reviews/INTEGRATION-B155-WORLD-H5.md)

2026-11-08，B154 修正数据归属库存、Java 身份比较误判与成人资格测试定位。39 项独立复验及五个跨服务拒绝／合法比较样例通过；运行归属和完整 CI 继续待验。 [B154](takeover/mobile-figma-20261103/reviews/INTEGRATION-B154-DATA-OWNERSHIP.md)

2026-11-08，B153 合入经过独立安装、四端构建与 680 项移动源码复验的依赖修补，高危／严重由 37 降为 1。移动 Vite 余项继续处理，安全门禁保持失败；新构建的真实链路和正式签收待验。 [B153](takeover/mobile-figma-20261103/reviews/INTEGRATION-B153-FRONTEND-DEPENDENCY-VERIFIED.md)

2026-11-08，用户恢复移动端推进。Grok 接续依赖构建、库存与门禁、真实分页和清理确认。禁止访问页已真实显示成人拒绝并退出返回登录，Cookie 清理未达到验收要求，已保留失败。Codex 20% 预留继续有效。 [本轮恢复](takeover/mobile-figma-20261103/RESUME-20261108.md)

2026-11-07，本轮按用户确认的 Codex 20% 额度预留安全收口。B147—B151 已审核成果在 dev；B152 保留自动清理失败与独立释放确认。未验依赖候选、26 项 CI 失败的后续计划和探针已记录并归档。 [收口与续作](takeover/mobile-figma-20261103/RESERVE-CLOSE-20261107.md)

2026-11-07，B152 真实 H5 观察到成长世界默认展示与五项读取，11 张表保持零。自动清理证书仍失败，Root 独立确认资源释放；整体租约和正式签收继续待验。 [B152](takeover/mobile-figma-20261103/reviews/INTEGRATION-B152-WORLD-DEFAULT-H5.md)

2026-11-07，B151 在冻结 H5 通过一次批量退出、两次旧会话刷新 401，并确认当前会话和另一账号保持。临时资源独立确认释放，正式签收待验。 [B151](takeover/mobile-figma-20261103/reviews/INTEGRATION-B151-DEVICES-BULK-H5.md)

2026-11-07，B150 在固定版本本机真实 H5 通过书架空态与本人首页／目录读回，资源独立确认释放。f69fd71f 远程 CI 已通过 7 个作业，契约数据回归 26 项失败及依赖审计继续待处理。 [B150](takeover/mobile-figma-20261103/reviews/INTEGRATION-B150-SHELF-EMPTY-H5.md)

2026-11-07，B149 修正历史证据摘要与原提交的绑定，29 项回归独立复跑通过，干净库完整证据门通过 108 项历史任务，远程证据门也通过；后续全量 P1R 回归仍有 26 项失败。 [B149](takeover/mobile-figma-20261103/reviews/INTEGRATION-B149-EVIDENCE-SOURCE-BINDING.md)

2026-11-07，B148 修复 CI 的临时对象存储缺失与 Kafka 参数分隔符，3 项回归和 80 项规则独立复跑通过，候选远程运行待验。 [B148](takeover/mobile-figma-20261103/reviews/INTEGRATION-B148-CI-RUNTIME-BOUNDARIES.md)

2026-11-07，用户恢复移动端工作，首轮已由 Grok CLI 接续工具链修复、真实 H5 复验和逐页验收队列。路由签收状态继续按实际回执维护。 [本次恢复记录](takeover/mobile-figma-20261103/RESUME-20261107.md)

2026-11-07，B147 已同步固定端口清单的工具链摘要，本机独立复跑静态检查 52 项及 CI 规则 80 项均通过。对应远程 CI 的 Linux／Windows 治理、Linux／macOS 前端及 Java 17 已通过；四项后续作业失败，按实际日志继续修复。 [B147 修复与复验](takeover/mobile-figma-20261103/reviews/INTEGRATION-B147-TOOLCHAIN-PORTS-PIN.md)

2026-11-06，移动端按用户要求安全收口并暂停。已审核源码和证据从 `origin/dev` 接手，待复核工作树另存为 61 份快照。33 条路由保留本地 UI 候选，逐页签收、Learning 事件消费、实机与部署继续单列。 [本次暂停交接](takeover/mobile-figma-20261103/PAUSE-20261106.md) · [跨机快照清单](takeover/mobile-figma-20261103/cross-machine-20261106/README.md)

用户于 2026-11-05 恢复本轮移动端改造。暂停资源回执保留，本轮后续分发由 Grok CLI 承接。DSH 已返回本周额度耗尽。本地 33/33 条路由进入 UI 候选。引导首次签署用三份模拟发布文档完成 9 个受控场景，IAM 本地 V18 到 V19 升级和 41 项候选检查通过，后续本机 Gateway 与 IAM TLS 合成签署链路 184 项通过。当前 H5 的本机 Chrome 复验三份模拟正文、签署落库、会话刷新与目标页过渡通过。本机学员服务完成学习目标保存、重试和读回，当前 H5 提交后到达定级入口。正式发布和部署后签署待验。当前组合通过 676 项移动端源码测试及 33 条匿名路由复验。旧综合练习接入共享画质。运行时画质降档通过源码和当前 H5 浏览器验证，真机帧率和内存压力待验。报告分享重试与跨周 54 项、关闭页及边界 255 项受控浏览器检查通过。报告分享经本机 Gateway 联调通过九次签发、读取和撤销请求。本机设备退出的同键回执、H5 键盘确认、列表读回及刷新拒绝通过。找回密码的 29 项本机隐私检查通过，实际验证码送达待验。33 条路由已登记源码调用边界，追溯签收仍待验。DEC-04 反馈时点待决策。真实服务、设备、读屏与部署单列待验。[移动监督账](takeover/mobile-figma-20261103/README.md)

移动端 B92 已整合 App 安全存储桥接，核对 748 个 App-Plus 资源、33 条路由与两端原生源码。H5 43 个离线浏览器场景通过。B98 的 iOS Keychain 和 B101 的 Android Keystore 均通过独立模拟器的写入、跨启动读回和删除验证。正式宿主、硬件密钥能力、实机读屏和部署待验。[iOS 模拟器 B98](takeover/mobile-figma-20261103/reviews/INTEGRATION-B98-IOS-SIMULATOR-KEYCHAIN.md) · [Android 模拟器 B101](takeover/mobile-figma-20261103/reviews/INTEGRATION-B101-ANDROID-SIMULATOR-KEYSTORE.md)

移动端 B87 本机定级会话创建和读回通过，真实目标与题库版本绑定，数据库确认 1 条会话和 0 条答案。B88 首题评分、同键重试和第二题读回通过，B89 当前 H5 复验通过，真实目标读回后键盘创建会话并显示首题。B90 本机十题定级和报告读回通过。B91 本机学习计划创建、同键重试及今日任务读回通过。B96 本机 H5 整轮作答、报告、自动计划及今日记录通过。B100 定级页暗色和高对比修正通过 34 项受控 H5 检查。真机和部署单列。[定级主题 B100](takeover/mobile-figma-20261103/reviews/INTEGRATION-B100-ASSESSMENT-THEME.md)[学习计划 B91](takeover/mobile-figma-20261103/reviews/INTEGRATION-B91-LOCAL-LEARNING-PLAN.md)[定级 B87](takeover/mobile-figma-20261103/reviews/INTEGRATION-B49-ASSESSMENT.md#b87-本机定级会话创建和读回)

移动端 B102 的逐题测评事件领取通过 4 项真实 MySQL 检查，含两个连接跳锁和过期凭据确认保护。B104 增加消息确认核心并通过 13 项受控发布测试和 5 项真实 MySQL 测试。默认本机启动检查通过，真实 Kafka、学习侧消费和错题详情分别验收。[测评事件领取 B102](takeover/mobile-figma-20261103/reviews/INTEGRATION-B102-ASSESSMENT-OUTBOX-LEASE.md)

移动端 B146 已通过成长世界五项真实默认读取，H5 与非空展示待验。 [成长世界接口 B146](takeover/mobile-figma-20261103/reviews/INTEGRATION-B146-WORLD-DEFAULT-OWNER-WIRE.md)

移动端 B145 在真实 IAM 读回成人学习资格拒绝与受限权限。禁止访问页继续验收。 [成人资格 B145](takeover/mobile-figma-20261103/reviews/INTEGRATION-B145-IAM-REJECTED-ELIGIBILITY-WIRE.md)

移动端 B144 已通过阅读受保护评分和同键重试。浏览器提交反馈与事件消费待验。 [评分 B144](takeover/mobile-figma-20261103/reviews/INTEGRATION-B144-READING-PROTECTED-SCORE-REPLAY.md)

移动端 B143 已通过权益页真实 H5 的公开目录、本人订单和权益空态。非空订单与支付继续待验。 [权益浏览器 B143](takeover/mobile-figma-20261103/reviews/INTEGRATION-B143-COMMERCE-H5-EMPTY.md)

移动端 B142 已核对设置硬刷新后保留外观，以及恢复系统主题的真实回执。本机画质保存单独通过。 [设置复验 B142](takeover/mobile-figma-20261103/reviews/INTEGRATION-B142-SETTINGS-H5-RELOAD-RESTORE.md)

移动端 B141 在真实本机服务完成定级重测。原报告保留，新会话首题可见。DEC-04 继续待决。 [定级重测 B141](takeover/mobile-figma-20261103/reviews/INTEGRATION-B141-PLACEMENT-RETEST-H5.md)

移动端 B140 通过课程书架的真实本人首页与空目录接口。H5 书架与真实拒绝继续验收。 [书架接口 B140](takeover/mobile-figma-20261103/reviews/INTEGRATION-B140-LEARN-CATALOG-OWNER-WIRE.md)

移动端 B139 合入发布阅读练习并通过新 H5 的真实创建与读回。评分和同键重试继续验收。 [阅读合入 B139](takeover/mobile-figma-20261103/reviews/INTEGRATION-B139-READING-PRACTICE-INTEGRATED-H5.md)

移动端 B138 的成长世界服务通过真实 MySQL 只读凭据验证，浏览器与部署待验。 [成长世界 B138](takeover/mobile-figma-20261103/reviews/INTEGRATION-B138-WORLD-READ-ONLY-JDBC.md)

移动端 B137 在本机真实服务通过阅读练习候选的键盘进入、会话创建与同题读回。源码合入与评分继续验收。 [阅读练习 B137](takeover/mobile-figma-20261103/reviews/INTEGRATION-B137-READING-PINNED-PRACTICE-H5.md)

移动端 B136 已在真实本机网关验证客服 H5 的本人空列表。正式分页契约与工单写入待验。 [客服浏览器 B136](takeover/mobile-figma-20261103/reviews/INTEGRATION-B136-SUPPORT-H5-LEGACY-EMPTY.md)

移动端 B135 在平板大小的 H5 浏览器中通过五条路由的 53 项受控检查。原生 iPad 与读屏继续待验。 [平板检查 B135](takeover/mobile-figma-20261103/reviews/INTEGRATION-B135-TABLET-H5-A11Y.md)

移动端 B134 已通过 Learning Java 客户端的三个实际绑定请求。事件消费与复习投影仍待验。 [绑定 B134](takeover/mobile-figma-20261103/reviews/INTEGRATION-B134-LEARNING-JAVA-OWNER-BINDING.md)

移动端 B133 已接入偏好版本条件并实测一次外观保存。重载与恢复仍待验。 [移动设置 B133](takeover/mobile-figma-20261103/reviews/INTEGRATION-B133-MOBILE-PREFERENCE-IF-MATCH.md)

移动端 B132 已通过公开目录、本人订单和权益的真实网关读取。H5 与非空样本继续验收。 [权益读取 B132](takeover/mobile-figma-20261103/reviews/INTEGRATION-B132-COMMERCE-OWNER-READ.md)

移动端 B131 修复课程书架权限拒绝的状态映射，678 项源码测试通过。 [书架权限 B131](takeover/mobile-figma-20261103/reviews/INTEGRATION-B131-LEARN-HOME-OWNER-DENIAL.md)

移动端 B130 修复客服读取写快照的问题，10 项本机网关检查通过，工单表和快照表前后均为零。 [客服读取 B130](takeover/mobile-figma-20261103/reviews/INTEGRATION-B130-SUPPORT-READ-NO-SNAPSHOT.md)

移动端 B129 已通过错误密码、未知账号找回及重复注册的本机真实 H5 验收。 [认证负向 B129](takeover/mobile-figma-20261103/reviews/INTEGRATION-B129-AUTH-NEGATIVE-H5.md)

移动端 B128 已通过偏好版本条件保存、幂等与旧客户端兼容的 31 项本机网关检查。新版 H5 保存与恢复继续验收。 [偏好版本 B128](takeover/mobile-figma-20261103/reviews/INTEGRATION-B128-LEARNER-PREFERENCE-VERSION.md)

移动端 B127 已通过个人页真实资料、目标和偏好读回，并在页面呈现已保存的学习摘要。 [个人页 B127](takeover/mobile-figma-20261103/reviews/INTEGRATION-B127-PROFILE-OWNER-H5.md)

移动端 B126 已在本机通过真实 H5 读回发布文章和同版本练习引用。练习会话和作答继续验收。 [阅读发布 B126](takeover/mobile-figma-20261103/reviews/INTEGRATION-B126-READING-PUBLISHED-H5.md)

移动端 B125 已核对 33 条路由的来源和最新验收层，每条单列缺项。 [逐页追溯 B125](takeover/mobile-figma-20261103/ROUTE-TRACE-CURRENT.md)

移动端 B124 已在本机核对客服空列表、无权和未知工单。工作台快照写入单列，H5 仍待验。 [客服 B124](takeover/mobile-figma-20261103/reviews/INTEGRATION-B124-SUPPORT-OWNER-READ.md)

移动端 B123 的偏好长请求、同键冲突及历史回执在本机真实数据库通过。H5 外观保存继续验收。 [偏好幂等 B123](takeover/mobile-figma-20261103/reviews/INTEGRATION-B123-LEARNER-PREFERENCE-FINGERPRINT.md)

移动端 B122 真实本机 Kafka 通过两条主题的 10 条权限和 25 项用例。Learning 实际消费继续验收。 [测评 Kafka 权限复验 B122](takeover/mobile-figma-20261103/reviews/INTEGRATION-B122-ASSESSMENT-KAFKA-ACL.md)

移动端 B121 登录 200 后进入个人页，注册 201 后进入引导。两条链路的浏览器 Cookie 与 IAM 响应一致。 [登录注册浏览器落点 B121](takeover/mobile-figma-20261103/reviews/INTEGRATION-B121-AUTH-H5-RETURN.md)

移动端 B120 本机语法作答的版本、归属和固定时间通过 Learning 服务身份读回。事件消费和进度写入继续验收。 [测评作答归属与版本读回 B120](takeover/mobile-figma-20261103/reviews/INTEGRATION-B120-ASSESSMENT-OWNER-BINDING.md)

移动端 B119 分级阅读字号及双语操作通过 86 项受控 H5 浏览器断言。实机读屏继续验收。 [分级阅读 B119](takeover/mobile-figma-20261103/reviews/INTEGRATION-B119-GRADED-READING-TOOLS.md)

移动端 B118 通过阅读文章的实库草稿、发布、独立绑定和学员详情读回。经网关进入 H5 练习与评分继续验收。 [阅读文章 B118](takeover/mobile-figma-20261103/reviews/INTEGRATION-B118-READING-ARTICLE-BINDING.md)

移动端 B117 通过本机报告分享匿名浏览器验证。同一链接撤销前显示实际报告空态，撤销后仅显示撤销状态。 [报告分享 B117](takeover/mobile-figma-20261103/reviews/INTEGRATION-B117-REPORT-SHARE-REAL-H5.md)

移动端 B116 通过两条阅读路由的键盘、鼠标、高对比和中英文 200% 字号复验。原生安装和读屏继续待验。 [阅读交互 B116](takeover/mobile-figma-20261103/reviews/INTEGRATION-B116-READING-KEYBOARD-AND-POINTER.md)

移动端 B115 核对 33 条路由和 71 处 Figma RC1 节点引用，各页继续追溯和签收。 [逐页追溯](takeover/mobile-figma-20261103/reviews/FIGMA-RC1-ROUTE-TRACE-20261106.md)

移动端 B114 复验找回密码 H5 的最后输入与即时提交。申请、确认和账号删短各有独立用例，实际验证码送达仍待验。 [找回密码 B114](takeover/mobile-figma-20261103/reviews/INTEGRATION-B114-RESET-IMMEDIATE-INPUT.md)

移动端 B113 完成阅读题内容版本的本机发布与受保护评分复验。四角色审批、正确和错误回执、仅阅读授权拒绝评分及撤回后拒绝通过。可读文章和移动端提交继续验收。[阅读评分 B113](takeover/mobile-figma-20261103/reviews/INTEGRATION-B113-READING-PROTECTED-SCORE.md)

移动端 B112 修复阅读草稿数据库测试入口。自动与手动隔离各通过 2 项，缺参拒绝，临时资源已释放。[数据库测试入口 B112](takeover/mobile-figma-20261103/reviews/INTEGRATION-B112-CONTENT-DRAFT-DB-GATE.md)

移动端 B111 将测评会话、作答和新报告的固定时间统一到库内会话起始值。真实 MySQL V12 上复现旧版差异，候选通过。既有回执保持原始快照。[固定时间 B111](takeover/mobile-figma-20261103/reviews/INTEGRATION-B111-ASSESSMENT-PIN-TIME.md)

移动端 B110 在本机完成同笔 H5 语法作答、服务端回执、测评库 19 项核对及真实 Kafka 读回。八个端口已释放。broker 权限、Learning 消费和部署分别验收。[语法作答到 Kafka B110](takeover/mobile-figma-20261103/reviews/INTEGRATION-B110-GRAMMAR-H5-KAFKA.md)

移动端 B109 合入阅读题草稿持久化。内容服务契约兼容及 309 项离线测试通过，真实 MySQL V34 两项通过。发布、评分、文章绑定和阅读页另行验收。[阅读草稿 B109](takeover/mobile-figma-20261103/reviews/INTEGRATION-B109-CONTENT-GRADABLE-DRAFT.md)

移动端 B108 合入默认关闭的测评消息发布开关。合并安装包通过 179 项离线测试和本机 Kafka 合成传输复验。实际浏览器作答接 broker 与 Learning 消费分别验收。[发布开关 B108](takeover/mobile-figma-20261103/reviews/INTEGRATION-B108-ASSESSMENT-KAFKA-OPT-IN.md)

移动端 B107 修正部分提交的逐题事件范围及重复判分。旧版差异复现，最终 175 项离线测试通过。现进入同一笔 H5 作答到 Kafka 的联合验收。[逐题作答 B107](takeover/mobile-figma-20261103/reviews/INTEGRATION-B107-ASSESSMENT-SUBMITTED-ITEMS.md)

移动端 B106 的独立测评候选通过本机 Kafka 模拟事件传输。数据库与 broker 的编号、关联字段和正文一致。部分作答事件修复进入发布合入门，真实浏览器作答接 broker、权限和 Learning 消费继续验收。[测评 Kafka B106](takeover/mobile-figma-20261103/reviews/INTEGRATION-B106-ASSESSMENT-KAFKA-TRANSPORT.md)

移动端 B105 在同一 H5 浏览器完成真实语法单题作答并显示服务端回执。测评库 17 项核对通过，包含题库快照与待发布事件。Kafka 和学习侧另行验收。[语法单题 B105](takeover/mobile-figma-20261103/reviews/INTEGRATION-B105-GRAMMAR-H5-OWNER.md)

移动端 B103 经本机 Gateway 读取真实内容目录，阅读精练空态与数据库的零篇可读文章一致。已发布文章详情分别验收。[阅读空态 B103](takeover/mobile-figma-20261103/reviews/INTEGRATION-B103-READING-EMPTY-OWNER.md)

移动端 B93 修正了「今日任务」误显示空态的问题。学习服务确认的到期条目进入就绪清单。原有课程任务导航与空态通过受控回归。真实浏览器确认三条到期记录逐项一致。B99 今日页 13 个受控视口场景通过，含四种高对比视口。练习完成与学习进度继续验收。[完整 H5 B96](takeover/mobile-figma-20261103/reviews/INTEGRATION-B96-H5-PLACEMENT-LEARNING.md)

## 分支

- **主线分支：`dev`**（跟踪 `origin/dev`）。原 `dev-redesign` 已并入 `dev` 并删除。
- 官网 V1 从隔离分支 `codex/official-site-v1-20261103` 整合，产品源码候选为 `0b45356d117735fdeff58fa9a6f477b742191f99`；源码整合不代表已部署，远端 `dev` 状态以远端引用为准。
- 整合基线 `origin/dev@0bafc67e` 与官网来源分支 `8a694055` 的共同基线为 `cb0b3d91`；合并保留 Web 学员端设计文档和官网候选两侧记录。`CHANGELOG.md`、`docs/STATUS.md` 的双方条目已合并，来源分支历史未重写。
- 历史证据、签收账与检查点里出现的 `dev-redesign` 是当时的分支名，保留原文。

## 官网 V1 候选（2026-11-03）

- 用户指定 11 月 2 日 Figma 定稿的 16 类页面、32 张桌面/手机主画板；确认“布局和素材 1:1，冲突文案统一为准确说明”。原文与调整见 [文案差异](06-design/v2-980plus/official-site-v1-20261103/COPY-DIFFERENCES.md)，不将准确说明称为逐字还原。
- C10 源码候选 `0b45356d` 的生产构建、类型检查、官网源码 53/53、64 组基础视口与两个真实 404 通过；本地视觉对照 32/32 主画板、20/20 UI MOCK 状态图通过，逐图继承与实际复看的范围见[独立审查](takeover/official-site-v1-20261103/REVIEW.md)。C8 的浏览器 15/15、延迟状态 52/52 单独归属 C8，见[追溯](06-design/v2-980plus/official-site-v1-20261103/TRACEABILITY.md)与 [QA](takeover/official-site-v1-20261103/QA.md)；全产品业务与上线验收为 `PARTIAL`。
- 真实 Gateway/内容/商业/IAM 联调、真实移动或低配设备、实际屏幕阅读器、真实服务器 HTTP 500 和部署均未验；运行中帧率/内存压力逐级降档未接入。模拟与历史 R1 签收不能代替这些证据。

## R1（迭代 2 第二轮重设计）

| 项目 | 状态 | 依据 |
|---|---|---|
| R1 卡墙 | **完成**：R1-001…R1-115 共 115/115 张，IT-1…IT-7 全部签收（2026-10-11，基于合并提交 `7a6ac0a2`） | [CARD-LEDGER](takeover/CARD-LEDGER.md) §0.1、§6；[LUNA-SIGNOFF](takeover/LUNA-SIGNOFF.md) |
| 原 114 卡墙 | 已被 115 卡账取代，GAP-WALL-114 / RES-WALL-114 已 CLOSED（2026-10-11）；过期材料已从当前工作树清理 | [CARD-LEDGER](takeover/CARD-LEDGER.md) §0.1 |
| R1 计划 | [dev-plan-R1](06-design/v2-980plus/redesign/dev-plan-R1.md)（IT-1～IT-7） | — |

## 移动端 Figma 新一轮改造（2026-11-03）

- [本轮监督账与交接](takeover/mobile-figma-20261103/README.md)：以 `f01cddc6` 为候选基线，33 条正式路由分批推进，Grok、DSH 使用隔离工作树执行，Root 分发与审核；用户后续已停止 Codex 子代理。当前仍为未签收候选，不代表新一轮页面、真实服务、设备或部署已验收。
- 2026-11-04移动改造增量：18/33条路由进入本地UI候选整合，最近错题报告Root13项源测试、55核心/21身份检查通过；共享会话44项与启动偏好18项源测试另行通过；完整DoD、实服与设备未签收。DSH已收到实际402额度用尽回执并冻结在途工作，Grok继续；[审核与停点](takeover/mobile-figma-20261103/README.md)保留失败与未验候选。
- 首批六个关闭状态页与个人页已按冻结作者源码合入本轮独立集成候选，类型检查、H5 构建和 55 项针对性测试通过；原作者本地浏览器证据与 Root 局部审图见[组合审核](takeover/mobile-figma-20261103/reviews/INTEGRATION-B01.md)。组合树浏览器、完整追溯、真实服务和设备仍待验，登录/首页/小游戏/社交未在此批合入。
- Figma UIUX2.0RC1 的 QA12 说明与逐页设计确认来源、`TRACE_PENDING`、唯一写者和未执行证据见监督账；定级反馈时点仍待 DEC-04 确认。历史 MB 与官网、Web 记录的适用范围保持不变。

## 移动端 UI 规格

| 轮次 | 状态 | 文档 |
|---|---|---|
| 第 1 轮（mobile-uispec-20261017） | **34/34 页已批准** | [页面清单](design/mobile-uispec-20261017/PAGES.md)、[交互](design/mobile-uispec-20261017/INTERACTIONS.md) |
| 第 2 轮（mobile-uispec-v2） | **3/34 已批准**：login、onboarding、home；**已暂停** | [页面清单](design/mobile-uispec-v2/PAGES.md)、[审查](design/mobile-uispec-v2/AUDIT.md) |

## 正式页面 UI 逐页重设计（MB 移动 / LW Web）

来源：[UI-PAGE-AUDIT](takeover/UI-PAGE-AUDIT-20261013.md)。下表所有提交均已在 `origin/dev`（2026-10-26 推送）。

| 页面 | 状态 |
|---|---|
| MB-001 登录 / MB-002 注册 / MB-003 找回密码 | 已签收并推送（PUSHED_SCOPED） |
| MB-004 新手引导 | 已签收并推送（PUSHED_UI_SCOPED） |
| MB-005 受限访问 | UI 本地验收通过（`758dc0fb`），现已在 dev |
| MB-006 测评 | C8 已签 UI_ACCEPTED_LOCAL（2026-10-21，`8a66cc73`） |
| MB-007 首页 | C8 候选稿未签（`b64db8e9`），2026-10-21 暂停 |
| MB-008 及以后 | 未开始（PENDING） |
| Web LW-001/002/003 登录/注册/找回 | 已签收并推送（PUSHED_SCOPED）；其余 Web 页 PENDING |

## Figma Web 学员端设计覆盖

- [当前覆盖清单与恢复入口](06-design/v2-980plus/redesign/figma-web-learner/README.md)：保留全部 980 条来源分类，当前成人 Phase 1 Web 范围为 484 条需求，另按 236 项业务义务、33 类 PAGE、14 条 JNY、8 条 RULE 建立 291 项独立核对清单；这些计数不能相加为页面数或产品完成率。
- 当前状态为**设计与交互核验进行中，尚未全量签收**。已写入的页面、准备稿、实际接线及未验证状态分别登记，不以移动端页面补足 Web 覆盖。
- 当前连接的原型计时已校准，159个明确归属旧计时器已原位迁移；[本轮复核快照](06-design/v2-980plus/redesign/figma-web-learner/review-v3.md)记录累计1074根、Auth/Consent原入口接线和阅读语法4/19原页批次。口语自评与汉译英保存确认v5仅固定浏览器样例通过。Auth视觉整理失败后已有指定原生完整性复核，失败原件保留，视觉仍待小批修正。484需求/291义务均未整项签收；普通学习空间、其余业务接线、完整草稿、响应式和无障碍仍在推进。本聊天每小时自动续办保持有效。
- 本节不升级上表 LW/MB 的实现签收、R1 历史签收或部署状态。

## 部署

- 2026-12-11 实测 SJC。公网入口为 `phrasestar.clyune.com`（官网）、`learn.clyune.com`（学员 Web）、`admin.phrasestar.clyune.com`（后台）、`mobile.phrasestar.clyune.com`（移动 H5）、`api.clyune.com`（网关）。旧后台和移动域名跳转到上述入口。
- 现网使用多版本镜像，Gateway `bf9ee6b1`、IAM `b9a7739f`、官网 `58711c87-ps`。`4990dd29` 是服务器代码目录提交。15 个后端就绪探针均通过，登录后业务流程待验证。镜像清单和巡检范围见[线上发布门禁记录](07-operations/sjc-release-gate-2026-12-11.md)。
- 2026-12-11 发布核查时，远端 `dev` 为 `b714ef84`，该提交的 CI 在 `pnpm test:p1r` 步骤失败。本次未启动发布前备份、迁移或部署。
- 旧德国服务器 `37.120.160.36` 与 `clyunedev.com` 域名已不是当前环境；其过期记录已从当前工作树清理。
- 编排资产仍在 `infra/docker/clyunedev/`（目录名沿用历史名称），操作步骤见[单机预发布手册](07-operations/clyunedev-single-host-pre-release-runbook.md)，域名与 IP 以本页为准。

## 文档入口

- 接手：本页 → [根交接](../CURRENT-HANDOFF.md) → [迭代 2 进度页](06-design/v2-980plus/redesign/CURRENT-PROGRESS.md) → [文档中心](README.md)。
- 旧交接和已取代的卡墙材料可通过 Git 历史追溯；签收账与证据仍在原位置。
