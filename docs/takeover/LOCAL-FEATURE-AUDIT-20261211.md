# 语学星功能盘点与本机复验 · 2026-12-11

语学星首期面向成年英语学习者。产品主线是选目标、做定级、生成今日计划、练习与反馈、错题复习、查看报告。官网负责介绍和引流，Web 与移动 H5 面向学员，后台负责教研、内容审核与运营。首期按题库和版本化规则评测。生成式 AI、实时陪练和未成年人/K12 分属后续阶段。 [首期业务设计](../06-design/v2-980plus/phase1-business-operation/README.md)

**本次结论**　公开官网可以体验。本机 IAM HTTPS 和测试协议版本已恢复。学员 Web 与移动 H5 分别用新账号走到今日任务，均读到 3 项任务。后台完成一篇测试课文的双审发布，学员 Web 书架可见。听说写、社交与商业化仍按下表的证据范围判断。

## 四端巡检问题修复与复验

2026-12-11 在本机 `dev` 修复上轮巡检中记录的登录、权限、排期词包、H5 偏好和官网测试问题。只重建了 PhraseStar 的 IAM、学员 Web、移动 H5 和后台。 [脱敏修复验收回执](evidence/FOUR-SURFACE-FUNCTIONAL-FIXES-20261211.json)

| 问题 | 修复与复验 |
| --- | --- |
| 学员端身份核验限流 | 在 Web 浏览器控制复现一次 IAM `429`，页面停在原来的今日任务地址并提示重试。身份未确认期间发出 0 次今日任务请求，解除限流后的重试返回 200。H5 复用短时间内的本人资格及引导读取，连续切换 12 个页面未触发身份限流。 |
| 后台硬刷新要求重新登录 | 登录、续期和退出使用 IAM HTTPS。浏览器确认使用 Secure、HttpOnly Cookie。刷新工作台后续期返回 200，页面保持登录；正常退出返回 200。 |
| 后台权限与接口错配 | 导航、直接打开页面和相关信息面板使用同一权限判断。受限账号能打开工作台与人工恢复，恢复列表返回 200。该账号看不到没有内容管理权限和客服读取权限的入口，直接打开词汇管理会进入权限说明页。具备对应权限后，运营指标、词汇和题目读取可用。后台合成身份的临时权限已回收。 |
| 排期组件请求不存在的默认词包 | 排期先核对内容目录，缺少指定词包时显示空态并禁止新建排期。具有编辑相关权限的测试账号打开后台词汇、题目两页，均未发出对缺失 `VOCAB-PHASE1` 的详情请求。 |
| H5 偏好加载与恢复 | 页面的偏好编辑等服务端读回后再启用。测试从跟随系统切到浅色，刷新后仍选中浅色。在同一页面改回跟随系统，两次偏好写入均返回 200，服务端确认恢复为 `SYSTEM`。 |
| 官网测试固定要求空目录 | 测试按当前公开目录核对 SSR。已有课文时断言页面显示真实课文标题，空目录仍核对准备中提示。官网的会员和下载关闭条件继续参与断言。 |

四端应用测试 `1,057/1,057`，`pnpm test:p1r` `1,499/1,499`，IAM 跨域定向测试 `6/6`。学员 Web、移动 H5 和后台类型检查与生产构建通过。另复跑双端日报、周报和 4 条分享的生成、匿名查看与撤销。

## 四端功能巡检与实测

2026-12-11 在本机 `dev` 浏览器巡检了官网 21、学员 Web 35、移动 H5 33、后台 13 个入口。15 个应用后端就绪探针为 `UP`。入口计数含登录门禁、空态及未开放页面。注册、作答、分享和设置使用合成学员；后台用临时权限验证，结束后回收。 [脱敏四端回执](evidence/FOUR-SURFACE-FUNCTIONAL-CHECK-20261211.json)

| 端 | 实际通过的操作 | 可用边界 |
| --- | --- | --- |
| 官网 | 匿名样题能显示答错、答对及解释，帮助搜索和展开问答可用。公开目录读到 1 篇已发布课文，开始页跳转学员 Web 注册。 | 当前没有可买方案、安装包或应用商店入口。 |
| 学员 Web 与 H5 | 两端分别用新账号完成 HTTPS 注册、成人确认、三份协议、十题定级，生成 3 项今日任务。随后 Web 完成一次今日任务、一次词汇评分和一次错题变式补救，3 条回执写入 Learning，H5 用同账号读到完成 1 项、词汇评分 0/3 和补救通过。 | 听力素材、跟读评分、写作批改、购买、离线下载处于关闭或空态。H5 可读本人客服工单，新工单入口关闭。原生实机和找回密码的实际送达未覆盖。 |
| 阅读、报告与分享 | 新账号的 Web 受保护阅读判为 `FULL`，日报和周报各增加 1 次。另用已有同账号在两端读回相同日报和周报，4 条链接都通过生成、匿名查看及撤销。 | 报告没有记录有效时长。 |
| 设置 | H5 通过页面保存浅色偏好，接口返回 200，服务端重读为 `LIGHT`。 | 刷新后通过页面恢复原项的尝试未观察到写入。两个合成账号均已通过正常偏好接口恢复为 `SYSTEM`，并读回确认。 |
| 后台 | 正常站内切换覆盖 13 个入口。补齐对应服务权限后，工作台、词汇和题目列表可以打开，审计页面点「刷新」返回 200。 | 本轮覆盖后台读取和门禁。建稿、双审、发布写入沿用既有的独立复验记录。 |

本轮复现了以下问题。

- 学员端快速连续加载页面触发 IAM `429`。Web 在身份恢复遇到限流时会返回登录；改用正常站内导航后页面可用。H5 依照服务端等待时间复查，成长页和客服入口可重新打开，客服读回本人空工单。
- 后台登录后硬刷新请求 `/auth/token/refresh` 返回 403，浏览器回到登录页。逐页复查同时发现，只具备路由要求权限的账号在后台看得到入口，工作台、词汇、题目和人工恢复仍会因具体后端权限返回 403。补齐服务端要求的权限后可进入。词汇和题目页还会请求不存在的默认题包 `VOCAB-PHASE1`，返回 404。
- 官网有 1 项测试固定要求显示「课程准备中」。本机已有 1 篇公开课文，目录正常显示该课文。会员和下载页面的关闭提示及入口限制另行核对通过。

四端应用测试共 `1,056/1,057` 通过，唯一失败是上述官网断言。学员 Web `243/243`，H5 `692/692`，后台 `65/65`，`pnpm test:p1r` `1,499/1,499`。

## 学员 Web 与移动 H5 学习报告及分享复验

2026-12-11 在本机 `dev` 使用前轮同一合成学员。修复前，该账号在学员 Web 打开已发布的受保护阅读并作答。Assessment 返回 200 和 `FULL`，Web 显示答对，数据库写入 1 条已评分作答；阅读前后，日报和周报都显示新学 6、复习 3。Learning 当时只汇总本地活动，Assessment 保存的独立阅读完成没有进入报表。 [脱敏浏览器与数据库回执](evidence/LEARNER-WEB-H5-REPORT-SHARE-20261211.json)

修复后，Learning 按学习日区间从 Assessment 读取本人已结束的独立阅读，每个会话计一次，正确率采用服务端的正确题数和已评分题数。未结束的会话不计入完成，错题投影与已结算任务不重复计数。日报、周报和新签发的分享使用同一套统计；Web 签发绑定页面所示的日期范围。Assessment 的读取接口未向 Gateway 公开，直接从 Gateway 访问返回 404。

| 复验 | 学员 Web | 移动 H5 |
| --- | --- | --- |
| 日报（12 月 11 日） | 新学 8、复习 3 | 独立登录，同一周期和统计摘要，页面显示新学 8、复习 3 |
| 周报（12 月 7–13 日） | 新学 8、复习 3 | 独立登录，同一周期和统计摘要，页面显示新学 8、复习 3 |
| 生成与匿名查看 | 日报、周报分别签发链接，匿名页显示对应周期和学习数量 | 日报、周报分别生成并复制链接，匿名页显示相同统计 |
| 撤销 | 两条撤销均落库，同键重放返回原回执 | 两条撤销均落库，同键重放返回原回执 |

每期新学增加的两次分别是本轮 Web 阅读和前轮 H5 阅读。Assessment 实库中，两次阅读各有 1 条 `FULL` 作答和 1 条评分事件；通过 Web 重放后仍为 2 条作答。两端私有报表响应中的正确率同为 45%，有效时长无记录。4 条链接均使用无登录信息的浏览器会话匿名打开，响应仅含公开字段。撤销后刷新，匿名页显示已撤销，接口只返回 `REVOKED`。覆盖 BC-064/065/066/068 与 IC-033。

最终通过学员 Web 全量测试 `243/243`、Assessment 与 Learning 定向 Java 测试 `39/39`、`pnpm test:p1r` `1,499/1,499`、契约校验、Web 类型检查和生产构建。

## 学员 Web 与移动 H5 同账号同步复验

2026-12-11 在本机 `dev` 用上轮同一合成学员登录 Chrome 学员 Web 1440×1000，完成三次真实作答，再用独立的 H5 390×844 登录会话读取结果。两端 IAM 会话对应同一学员。 [脱敏验收回执](evidence/LEARNER-WEB-H5-SYNC-20261211.json)

| 链路 | Web 写入 | H5 独立读回 |
| --- | --- | --- |
| 今日任务 | 从今日任务打开 `266001`，题库规则判为 `FULL`，Learning 写入 1 条 `TODAY / COMPLETED`。页面的今日完成数从 2 增到 3。 | 显示今日已完成 3 项，待办 0 项。Web 与 H5 同读 Learning 的当前学习日完成数。 |
| 词汇复习 | 在词汇页对 `266002` 故意选错，Assessment 判为 `ZERO`，Learning 写入 1 条 `VOCABULARY / COMPLETED`，评分为 0/3，SRS 次数从 1 增到 2。 | 词汇页显示同一条 0/3，读到相同的题目 ID、服务端评分和下次复习时间 `2026-12-12 14:59`（台北时间）。 |
| 错题补救 | 从错题 `266005` 打开主谓一致变式 `266004`，Assessment 判为 `FULL`，Learning 写入 1 条 `REPAIR / PASSED`。复验解决了保存成功后 Web 仍标为「待处理」的问题。 | 同一条错题显示「本次补救已通过」，与 Web 刷新后的状态相同。 |

测试前仅将该合成学员的两条未来复习项 `266001`、`266002` 提前到期。错题来源 `266005` 使用同账号在真实 Assessment 服务提交错误选项获得，正式验收的三条结果均由 Web 页面作答生成。全库按本人及 Assessment 会话关联核实已结算记录从 4 条增到 7 条。最终构建上三条请求同键重放均为 200，记录数保持 7 条。

Web 今日、词汇和错题页面接入与 H5 相同的已核验作答和完成接口。今日完成数、最新词汇评分和补救状态从 Learning 持久化回执读回。Web 错题队列只展示已知答错的作答事实，账号的订正登记等辅助记录不进入错题列表。覆盖 R1-034、R1-050/051、R1-054/055/057 和 BC-027/038、BC-045/047/048、BC-055/057/058/062。

学员 Web 和移动端全量 Node 测试合计 `935/935`，Learning 定向 Java 测试 `19/19`，`pnpm test:p1r` `1,499/1,499`，两端类型检查与生产构建均通过。

## 移动 H5 今日任务、词汇评分与错题补救复验

2026-12-11 在本机 `dev` 使用上轮同一合成学员，从 IAM HTTPS 登录开始，依次在 Chrome 390×844 的今日任务、词汇复习和错题本作答。浏览器连接实际 Gateway、Content、Assessment 和 Learning，三次作答均为 Assessment 规则评分，三条 Learning 回执均按关联的本人会话与作答记录核对 MySQL。 [本轮脱敏回执](evidence/MOBILE-H5-VERIFIED-PRACTICE-20261211.json)

| 链路 | 验收结果 | 持久化核对 |
| --- | --- | --- |
| 今日任务完成 | 在待学列表打开 `266002`，答题得到 `FULL`，任务完成接口 200，页面显示完成。今日队列从 2 项降到 1 项，已完成项从待办移除。 | 1 条 `TODAY / COMPLETED` 回执绑定同一 Assessment 会话与作答。SRS 次数加 1，阶段进入 `LEARNING`，下次复习时间已排定。对应 R1-034、BC-027/038、IC-023。 |
| 词汇复习评分 | 通过词汇页的作答入口打开到期词汇 `266003`，Assessment 判为 `FULL`，H5 显示服务端评分 3/3。 | 1 条 `VOCABULARY / COMPLETED` 与对应评分行。SRS 次数为 1，阶段 `LEARNING`，到期时间已后移，保留 `SM2_Q03_V1` 算法版本。对应 R1-054/055、BC-055/057/058、IC-032。 |
| 错题补救作答 | 从原错题 `266004` 打开内容服务关联的主谓一致变式 `266005`。提交后 Assessment 判为 `FULL`，错题本刷新后仍展示「本次补救已通过」。 | 1 条 `REPAIR / PASSED` 绑定变式作答，记录关系 `PRESENT_TENSE_SUBJECT_VERB_AGREEMENT_V1`，仅记录本次补救结果。对应 R1-050/051/052、BC-045/047/048/049、IC-030/031。 |

三条完成请求分别以同一幂等键重放，均 200 并返回原回执，复习阶段和计数只写一次。最终构建重启后再次核对了今日队列、词汇无到期项、已通过的错题与三条原回执。账号另保留 1 条联调时的真实完成回执，本轮正式跑通新增 3 条。

新增 Learning V16 记录已核验的练习分配、Assessment 作答与完成回执，并持久化服务端 SRS 阶段与次数。Content 提供已发布题目及明确的变式关联，Assessment 负责按冻结内容评分。词汇样本覆盖已发布定级题库中的到期词汇，补救样本覆盖该版本已建立关联的主谓一致题。没有关联题的错题仍给出不可作答状态。

移动端全量 Node 测试 `692/692`，Learning 和 Assessment 定向 Java 测试各 `19/19`，`pnpm test:p1r` `1,499/1,499`，移动端类型检查及 H5 构建通过。此次本机接通重建范围为 PhraseStar 的 Gateway、Content、Assessment、Learning 和 H5。报告分享的上一轮验收记录见下节。

本记录只包含语学星服务，其他项目的运行信息未收录。

## 移动 H5 四条链路复验

2026-12-11 使用已完成成人资格、协议、目标和定级的同一个合成学员，在本机 `dev` 用 Chrome 390×844 访问 H5，连接实际 IAM、Gateway、Learning、Assessment 和 MySQL。逐条核对页面、接口回执和业务库。 [脱敏验收回执](evidence/MOBILE-H5-CLOSED-LOOP-20261211.json)

| 链路 | 结果 | 浏览器、接口与数据库 |
| --- | --- | --- |
| 今日任务完成写入 | 受阻 | Learning 今日接口 200，页面列出 3 项，响应均有题目版本指针。H5 对这些条目没有作答入口，现明确提示暂不可作答。用同一账号请求契约中的完成接口得到 404，Gateway 与 Learning 均缺少对应运行时入口。3 项仍为初始阶段，旧版今日任务表无该账号写入。对应 R1-034、BC-027/038。 |
| 词汇复习评分 | 受阻 | 复习批次 200，返回 `RECOVERY_REQUIRED / UNTRUSTED_REVIEW_EVIDENCE`，可答题目为 0。缺少可信作答的写入请求得到 409，复习评分表和 SRS 复习次数均无新增。现有批次缺少复习项与本人 Assessment 评分、内容版本及有序写入证据的关联。对应 R1-054/055、BC-055/057/058。 |
| 错题补救作答 | 登记通过，作答受阻 | 从真实错题点「登记订正」，接口 200 返回 `PENDING` 并写入 1 条登记。页面说明当前没有可作答的补救题。修复旧接口凭提交就返满分的问题后，用同一补救引用提交缺少可信评分的请求得到 409，通过记录仍为 0。对应 R1-050/051/052、BC-045/047/048/049。 |
| 日报与周报分享 | 通过 | 两个周期均可生成和复制只读链接。匿名页只读到公开字段，同一标签页可切换到另一条链接。本人撤销落库，同一幂等键返回同一撤销回执。匿名刷新得到 `REVOKED`，响应只含状态字段。对应 BC-064/066/068 与 IC-033。 |

报告服务将 MySQL `DATETIME` 的 UTC 时间换算后按学习日汇总，并排除只登记尚未作答的订正。当轮样本报告读到 1 次已投影的新学活动、0 次复习，有效时长无记录。受保护阅读随后接入日报和周报，见[双端学习报告复验](#学员-web-与移动-h5-学习报告及分享复验)。该轮 H5 同时修复了匿名标签页换新链接后继续显示上一条报告状态的问题。

本机 Learning 应用既有 V15 撤销幂等迁移并通过历史和授权复核。只重建了 PhraseStar 的 Learning 与移动 H5。移动端全量 Node 测试 `692/692`、Learning 定向 Java 测试 `29/29`、`pnpm test:p1r` `1,499/1,499`，移动端类型检查与 H5 构建通过。

## 移动端首轮功能验收

2026-12-11 在本机 `dev` 的移动 H5 构建上逐一检查了 `pages.json` 的 33 个入口，覆盖已开放页面、公开入口和受限页面。手机视口为 390×844，另以 1024×768 核对首页可见内容与横向宽度。主流程通过真实 IAM、Gateway 及业务服务，使用合成账号和课文。 [脱敏验收回执](evidence/MOBILE-H5-FUNCTIONAL-20261211.json)

| 流程 | 本机功能结果 |
| --- | --- |
| 注册、登录、年龄与协议 | IAM HTTPS 注册 201、登录 200。三份分别使用 `terms-v3`、`privacy-v4`、`adult-v5` 的合成发布文档，浏览器逐份打开并提交，IAM 实库确认各自版本的 3 条有效同意。未成年测试账号显示拦截理由。退出返回登录，直接打开受保护页也要求重新登录。 |
| 学习目标、定级与今日 | 保存零基础 / 每日 15 分钟，Assessment 实库有 10 条定级作答，移动首页显示 3 项到期复习，点击进入今日任务后仍读到这 3 项。这组到期项目只有读回证据，完成写入未验收。 |
| 课程与普通阅读 | 已发布课文可从移动书架打开。合成阅读材料 `mr-ab7511` 经校验、双审发布及题目绑定，正文、字号按钮、译文和翻段均已操作。页面打开受保护练习，创建、读取和提交均为 200，最后一题显示「正确」和保存回执。Assessment 实库在版本 `266104` 记录 1 次 `FULL`。 |
| 语法、错题与报告 | 故意答错一题，Assessment 提交返回 200，页面显示保存回执。随后错题本读到 1 条且可查看错因，登记订正返回有补救引用的 `PENDING` 回执，页面显示一条通知。日报与周报均返回 200，当前周期为 `PARTIAL`，完整报告、签发分享和补救作答另验。匿名缺少引用的链接显示不可用。 |
| 个人资料、设置、设备与客服 | 个人资料读回目标。浅色偏好保存后硬刷新仍选中浅色，复验后恢复跟随系统。成功退出另一个测试设备，当前设备仍在线。客服读到本人空工单。找回密码入口可打开，验证码送达未验。 |
| 其他已访问入口 | 成长、权益、形象、自习室和游戏显示各自的真实读取结果、空态或开放说明。当前词汇复习返回 `RECOVERY_REQUIRED / UNTRUSTED_REVIEW_EVIDENCE`，仍无法提交评分。旧综合题组、听力、跟读、写作、购买、离线下载和新工单处于关闭或未开放状态。 |

修复了三处本机可复现的问题。移动端合并同一页面的在途权限校验，临时 429 保持权限未通过并给出重开提示，避免把已完成引导的账号误送回年龄确认。首页按与今日任务相同的规则统计服务端确认的到期复习。错题本识别 Learning 旧投影中真实的 `OPEN / REVIEW` 组合，展示原有原因与订正登记，保留新版详情接口和未知状态校验。订正只显示一条回执。

本机单独更新 PhraseStar 的 H5 镜像，并对本机 Assessment 启用 `ASSESSMENT_PROTECTED_READING_ENABLED=true`，沿用 IAM 服务身份进行受保护评分。最终合成阅读课文保留在本机供复验，两篇中途测试稿已取消发布，临时教研权限已回收。内容后台另复现了长编码发布时事件去重键超限，此轮阅读用符合运行边界的短编码完成。正式公开协议预览仍需要配置可访问的 HTTPS 官网来源。

移动端全量 Node 测试 `691/691`，`pnpm test:p1r` `1,499/1,499`，均无失败与跳过。移动端类型检查和 App 资源构建通过，原生安装、设备上的实际登录与学习流程单列验收。本轮只对 PhraseStar 本机服务执行了重建。

## 四端全量测试复验

本机 `dev` 工作区复现了上轮留下的 4 项失败。后台 3 个用例在组件初始化时停止，移动端的 1 个失败来自整个测试文件未加载。修复集中在测试代码。

| 范围 | 根因与修复 | 定向结果 |
| --- | --- | --- |
| 后台审计 | 原测试桩缺少审计页导入的收口看板查询和提示函数。补齐依赖后，复验旧请求和错误不能覆盖新结果、分页去重与失败重试、刷新或筛选后忽略旧分页。账号切换用例现在会等旧账号的在途分页回包，确认它不会进入新账号的列表。 | 3/3 |
| 移动协议文档 | 测试硬编码 Grok 留在 `/tmp` 的 TypeScript 加载器路径。改用仓库内已有的移动端加载器，恢复条款与隐私链接的开发和发布配置、HTTPS 与凭据校验、浏览器和原生打开方式等 7 个用例。 | 7/7 |

首次四端全量复跑还发现移动成人同意测试要求两端协议模块源码完全相同。上轮 Web 改为逐份读取 IAM 发布信息后，源码已经不同。该用例改为验证两端三项必签协议的用途码、标签和默认不勾选行为，并继续覆盖移动端的旧摘要兼容与签署入口边界。包含两端成人同意测试的最终定向复跑为 `16/16`。

官网、学员 Web、移动端和管理后台的全量 Node 测试覆盖 168 个测试文件，`1,054/1,054` 通过。`pnpm test:p1r` 覆盖 43 个测试文件，`1,499/1,499` 通过。两套均为 0 失败、0 跳过。结果对应本地 `dev` 源码，浏览器和部署验收见各自记录。

## 学员 Web 七项测试修复复验

在本机 `dev` 工作区复现上轮留下的 7 项失败。4 项断言仍指向旧实现，另外 3 项定位到移动错题本改版后的展示回归。

| 失败用例 | 根因与修复 |
| --- | --- |
| `b3-grammar-page` | 原断言仍查找移动语法页旧版的排序、填空本地状态。现在验证草稿按账号隔离，只保存选中的语法点和内容版本，作答交给练习组件。 |
| `content-release` | 旧断言把后台也当作只读端。现在验证学员 Web 和移动端保持只读，以及后台策略的提交、批准、启用各自受独立 IAM 权限和审核状态约束。 |
| `grammar-reading-pack` | 旧断言要求移动阅读正文显示独立题包。现在验证移动语法显示实际题数并处理无题情况，已发布阅读内容用版本化练习引用进入独立练习页。 |
| `practice-feedback` | 旧断言在移动阅读正文页查找反馈。现在检查独立练习页的作答中和已完成两条路径：先显示保存回执，再显示反馈，最后说明下一题或练习已完成。 |
| `empty-book` | 移动错题本没有使用接口返回的空态、投影版本及逐条补救引用。已接回这些字段，区分尚未练习、练习全对和读取失败。旧响应缺少状态时显示通用空态。 |
| `mistake-admission` | 移动改版后，只有空列表会说明错题收录规则。已把规则移到错题页副标题，空态和有错题时都显示“错题本只保留整次答错的练习”。 |
| `variant-repair` | 移动错题的通用状态可能把一次补救通过写成“已掌握”。列表与详情统一显示“本次补救已通过”，已关闭的错题行去掉重复的掌握度标签。 |

定向测试 `21/21` 通过。学员 Web 全量 `node scripts/dev/run-node-tests.mjs apps/learner-web/tests` 为 `243/243`，`pnpm test:p1r` 为 `1,499/1,499`。移动错题本、语法、阅读练习以及后台策略权限相关测试合计 `46/46` 通过。学员 Web 和移动端的类型检查均通过。本轮在本地源码上验证。

## 学员 Web 独立协议版本复验

在 `b714ef84` 基线上只纳入本次 Web 修复，构建并替换本机 `learner-web`。Web 从 IAM 逐项读取已发布版本和摘要，提交时绑定用户确认的文档。提交前发现版本或摘要发生变化会要求重新确认；读取不到完整发布信息时暂停提交。账号设置撤回学习同意时，读取本人已记录的成人学习文档版本与摘要。

使用新合成学员，在本机 Chrome 经 IAM HTTPS 注册，完成成人确认，页面逐项显示下列版本。三个 `PUT /api/v1/iam/consents` 各返回 200。数据库中此账号恰好有三条同意记录，三条都是 `GRANTED`，当前记录的版本和摘要都与各自 IAM 发布文档一致。

| 文档 | 浏览器展示、提交和 IAM 落库的版本 |
| --- | --- |
| 账号条款 | `local-uat-web-terms-v3` |
| 隐私说明 | `local-uat-web-privacy-v4` |
| 成人学习资格 | `local-uat-web-adult-v5` |

继续保存零基础、每日 15 分钟的目标，完成 10 题定级并从报告进入「今日任务」。Assessment 落库 10 条作答，今日接口 200，Learning 库和页面均读到第 2 版有效计划、3 项任务。三个独立版本保留在本机测试控制面。 [脱敏复验回执](evidence/WEB-CONSENT-VERSIONS-20261211.json)

该轮学员 Web 类型检查及相关回归 45/45 通过。`pnpm test:p1r` 为 1,499/1,499。该轮学员 Web 全量 Node 测试为 236/243，剩下的 7 项已在后续源码复验中修复。 [七项修复结果](#学员-web-七项测试修复复验)

## 修复后浏览器复验

2026-12-11（台北时间），在原 `b714ef84` 四端构建上复跑。PhraseStar Compose 增加了只绑定 `127.0.0.1:18087` 的 TLS 入口，IAM 容器从该主机端口退出直连，服务间仍走原 Docker 网络。单独校验证书后，IAM 健康、公钥和浏览器注册均通过。证书有效至 2027-01-10 11:53（台北时间），浏览器复验使用单独 Chrome 进程，只信任本轮公钥，macOS 钥匙串未写入。后台当前仍通过本机 Gateway 发起登录。

首轮复验时，IAM 控制面发布 `local-uat-20261211-v2` 本地测试版本，涵盖账号条款、隐私说明、成人学习资格及两项独立的可选/能力配置。三份必签正文有各自摘要，明确标记为模拟测试。首轮 Web 把条款版本用于另外两项，独立版本会导致两个 409，因此当时使用同一批发布版本验证。该兼容问题随后已修复，见上节。

| 流程 | 浏览器与服务回执 | 实库及结果 |
| --- | --- | --- |
| 学员 Web | 注册经 IAM HTTPS 返回 201。成人确认、三项同意、保存零基础/15 分钟目标、十题定级均完成。页面显示 A1、答对 3/10，从报告点击「查看今日状态」。 | Assessment 保存 10 条作答，IAM 保存 3 条有效同意。今日接口 200，计划第 2 版 `ACTIVE`，页面和库里均有 3 项任务。 |
| 移动 H5 | 独立账号 HTTPS 注册 201，逐项打开三份模拟正文后提交。保存零基础/15 分钟目标，十题测评显示 A1、29 分，点击「查看今日状态」。 | Assessment 保存 10 条作答，IAM 保存 3 条有效同意。`plans:ensure` 和今日接口均为 200，计划第 2 版 `ACTIVE`，页面和库里均有 3 项任务。 |
| 后台双审发布 | 四个合成身份分别建稿/送审、初审、终审、发布/同步。作者尝试自审返回 403。版权与审核报告绑定用 API 准备测试前置，审核、发布和同步均通过浏览器按钮。 | 发布 202 时不可见，同步 200 后可见。`local-uat-dual-193a971c` 在库中为 `PUBLISHED`，保留 2 条审核记录，发布模式为 `DUAL`。学员 Web 书架随后显示该课文。 |

后台默认审核模式已恢复简审，四个测试账号的临时后台权限已回收，已发布的合成课文保留在本机。复验覆盖本机合成数据；正式协议发布、生产部署、原生设备和完整逐页验收另有各自范围。 [脱敏复验回执](evidence/LOCAL-FEATURE-RETEST-20261211.json)

## 修复前浏览器观察

2026-12-11（台北时间），本机 `dev` 与 `origin/dev` 均指向 `b714ef84`。运行对象为 Docker Compose `phrasestar-dev-u0vemm`，23 个容器运行中，三个初始化/迁移任务退出码为 0。源码测试包含工作区里的未提交 P1R 修复，浏览器访问的是原运行镜像。使用虚构账号表单输入、只读 HTTP 请求和数据库计数进行核对。

| 入口 | 实际操作与观察 | 结论 |
| --- | --- | --- |
| [官网](http://127.0.0.1:18182/) | 首页选择 `reading`，页面显示“答对了”和 `enjoy` 后接 `-ing` 的解释。帮助中心搜索“复习”显示相关问题。开始页有学员 Web 注册和登录入口。 | 匿名试题反馈、帮助搜索、引流入口可用。 |
| [课程](http://127.0.0.1:18182/courses) · [会员](http://127.0.0.1:18182/pricing) | 课程页能看到六种学习方向和目标选择，公开课程区显示“课程准备中”。会员显示“暂无可展示的会员方案”。官网投影 API 为 200，内容和商业来源头均为 `gateway`，状态为 `empty`。 | 真实后端空态。本机公开课程、会员方案、下载渠道、公告均为空。 |
| [互动世界](http://127.0.0.1:18182/world) · [服务状态](http://127.0.0.1:18182/status) | 有房间、词语小游戏、留言墙介绍和拼句小火车预览。服务状态页明确说明没有实时监测结果。 | 互动世界是本地示例，不保存学习记录或账号资产。服务状态页是说明页。 |
| [学员 Web](http://127.0.0.1:18180/) | 登录页、注册表单可打开。点登录后提示“登录没有完成，请稍后重试”。浏览器发起 `OPTIONS` 和 `POST` 至 `https://127.0.0.1:18087/api/v1/auth/login`，均记录 `net::ERR_SSL_PROTOCOL_ERROR`。 | 修复前 TLS 握手失败。 |
| [移动 H5](http://127.0.0.1:18183/) | 登录和注册页可打开。登录按钮发起相同 HTTPS 请求，得到相同 TLS 错误，并给出通用失败提示。 | 修复前 TLS 握手失败。 |
| [管理后台](http://127.0.0.1:18181/) | 进入工作台时跳转登录。登录请求 `POST http://127.0.0.1:18070/api/v1/auth/login` 收到 HTTP 503，响应为 `SERVICE_UNAVAILABLE` / `iam.consent.version_unavailable`。界面显示“账号或密码不正确”。 | 修复前无活动协议版本，界面错误提示仍有误导风险。 |

运行读回补充：Gateway `/api/v1/health` 为 200。直接通过 HTTP 请求 IAM 18087 `/actuator/health` 为 200，HTTPS 握手失败。Compose 给学员端的 IAM 参数是 HTTP，Web 和 H5 客户端只接受密码发送到 HTTPS，因此回退到固定 HTTPS 地址。IAM 库的账号、主体、协议文档版本和当前同意记录均为 0，Learner 档案为 0。Content 库有 10 条定级题，Assessment 定级会话为 0。匿名请求 `/api/v1/learning/today`、`/api/v1/onboarding/daily-tasks/today`、`/api/v1/admin/ops/audit` 均为 401。 [Web IAM 地址选择](../../apps/learner-web/src/platform/gateway.ts) · [H5 IAM 地址选择](../../apps/mobile/src/platform/gateway.ts) · [IAM 协议版本规则](../../services/iam-service/src/main/java/com/englishflow/iam/domain/JdbcConsentPolicy.java)

## 学员功能与证据

下表的历史记录各有固定提交、服务组合和测试账号。Web 原型与移动 H5 样例各自保留验收范围。

| 模块 | 能力与已知边界 | 证据 |
| --- | --- | --- |
| 账号、成人资格、协议、目标 | 本机 Web 和 H5 已通过注册、成人确认、三份模拟协议签署和目标保存。Web 另用三份独立版本复验并逐条核对 IAM 落库。正式协议发布和账号恢复另有验证范围。 | [Web 独立版本回执](evidence/WEB-CONSENT-VERSIONS-20261211.json) · [双端本机回执](evidence/LOCAL-FEATURE-RETEST-20261211.json) · [B121 登录注册](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B121-AUTH-H5-RETURN.md) · [B145 成人资格拒绝](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B145-IAM-REJECTED-ELIGIBILITY-WIRE.md) · [B127 目标与个人页](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B127-PROFILE-OWNER-H5.md) |
| 定级、计划、今日 | 本机 Web 和 H5 均已完成十题定级。两端可从今日任务打开可作答条目并写入完成。Web 写入后，H5 独立登录读到相同今日完成数。反馈时点 DEC-04 待验。 | [双端同步复验](#学员-web-与移动-h5-同账号同步复验) · [B141 重测](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B141-PLACEMENT-RETEST-H5.md) |
| 书架、词汇、复习 | 本机学员 Web 书架显示后台双审发布的合成课文。到期词汇在两端可作答，Web 写入的服务端评分和下次复习时间已在 H5 独立读回。词汇音频待验。 | [双端同步复验](#学员-web-与移动-h5-同账号同步复验) · [B140 目录读回](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B140-LEARN-CATALOG-OWNER-WIRE.md) |
| 语法练习 | 已有一条真实 H5 作答、服务端回执、测评库和 Kafka 同一事实的证据。Learning 对事件的持久化消费与后续复习仍需复验。移动语法草稿及实际题数的源码回归已通过。 | [B110 语法到 Kafka](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B110-GRAMMAR-H5-KAFKA.md) · [移动端逐页账](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/ROUTE-TRACE-CURRENT.md) |
| 普通阅读、分级阅读 | 普通阅读已有发布文章、练习会话、受保护评分和同键重试；B144 的真实评分是接口复验。B158 修了终题反馈并过源码测试，新 H5 的浏览器保存与同键复验未收口。分级阅读工具的键盘与字号样例已验，独立内容服务读与完整流程待验。 | [B139 阅读打开练习](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B139-READING-PRACTICE-INTEGRATED-H5.md) · [B144 真实评分](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B144-READING-PROTECTED-SCORE-REPLAY.md) · [B158 终题反馈](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B158-READING-FEEDBACK.md) · [B119 阅读工具](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B119-GRADED-READING-TOOLS.md) |
| 听力、跟读、写作 | 有入口和关闭状态。听力媒体授权、跟读录音/评分、写作有效批改缺少当前开放证据。十月历史盘点记录了音频授权和写作固定分占位。 | [十月功能可用性矩阵](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/FEATURE-AVAILABILITY-20261013.md) · [Web 听力页面](../../apps/learner-web/src/pages/B11ListeningPage.vue) · [Web 跟读页面](../../apps/learner-web/src/pages/B11SpeakingPage.vue) |
| 错题、报告、分享 | 本机两端可从真实错题打开已发布的关联变式。Web 写入的补救通过状态已在 H5 独立读回。双端日报和周报均计入已完成的受保护阅读，生成链接、匿名打开和撤销均已复验，H5 还验证了复制链接。 | [双端同步复验](#学员-web-与移动-h5-同账号同步复验) · [双端学习报告复验](#学员-web-与移动-h5-学习报告及分享复验) · [B120 测评归属](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B120-ASSESSMENT-OWNER-BINDING.md) |
| 成长、游戏、社交与离线 | 有等级、任务、赛季、头像等页面。冻结 H5 用真实服务核对过成长默认态和五项读取，涉及的 11 张业务表均为空。游戏和房间的联机/非空使用、资产装备保存与离线包下载缺少对应验收。 | [B155 成长默认状态](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B155-WORLD-H5.md) · [逐页账 MB-018…022](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/ROUTE-TRACE-CURRENT.md) |
| 权益、设备、设置、客服 | 权益页有真实空态，真实付款未开放。固定 H5 验过设备批量退出及旧会话刷新 401。合成学员用真实网关读到本人空工单及权限拒绝。偏好、客服提交、实际处理和新构建退出 Cookie 清除应分别核对。 | [B143 权益空态](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B143-COMMERCE-H5-EMPTY.md) · [B142 设置读回](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B142-SETTINGS-H5-RELOAD-RESTORE.md) · [B151 设备退出](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B151-DEVICES-BULK-H5.md) · [B156 H5 退出](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B156-H5-IAM-LOGOUT.md) · [B124 客服](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/reviews/INTEGRATION-B124-SUPPORT-OWNER-READ.md) |

## 后台、原生与设计交付

| 模块 | 已知进度 | 证据 |
| --- | --- | --- |
| 教研与发布 | 本机已复验建稿、送审、初审、终审、发布、目录同步和学员读回。此次用 API 绑定版权和审核报告，回滚未执行。 | [本机回执](evidence/LOCAL-FEATURE-RETEST-20261211.json) · [后台路由](../../apps/admin-web/src/router/index.ts) · [IT-6 历史验收](../../evidence/redesign/2026-10-11/rv2-ea1aa3c8/it6/report.md) |
| 运营、权限与治理 | 路由覆盖学员、权益、审计、权限、治理、客服和人工恢复。十月盘点记录过审计导出、客服处理和真实支付的限制。后台审计的三项源码回归已验证刷新竞争、分页重试及账号切换隔离。 | [十月可用性矩阵](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/FEATURE-AVAILABILITY-20261013.md) · [后台审计回归](../../apps/admin-web/tests/admin-audit-refresh-race.test.mjs) |
| 移动原生 | 同一 uni-app 项目承载 H5 与 App 目标。iOS Keychain、Android Keystore 分别有模拟器回执，正式宿主、实机、读屏和发布待验。移动新 Figma 轮次的 33 条路由仍为 `TRACE_PENDING`。 | [移动接手与原生证据](../../CURRENT-HANDOFF.md) · [逐页账](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/ROUTE-TRACE-CURRENT.md) |
| Web 新版图稿 | Figma 学员端有独立覆盖清单，列出成人 Phase 1 的 484 条需求和不同类型的 291 项核对项。整体仍在设计与交互核验。 | [Web 图稿与追溯入口](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/06-design/v2-980plus/redesign/figma-web-learner/README.md) |

## Grok 交接、测试与待核事项

- **历史签收**　2026-10-11 的 115/115 指 R1 的 IT-1 至 IT-7 在 `7a6ac0a2` 签收。2026-11-03 后的移动 Figma 改造为另一轮，Grok 和 DSH 分工实现，Root 负责独立复核与整合。 [R1 签收](LUNA-SIGNOFF.md) · [移动监督账](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/README.md)
- **11 月 8 日停点**　Grok 续作后审核合入 B158 阅读终题反馈、B159 Vite 修补、B160 许可证检查。184 份恢复记录与在途候选进入 `archive/cloudstudy-20261108-reserve2`。G464 已观察到主链成功信号，但严格的 `pageRoute=null` 检查仍失败。保留该失败及 G467 阅读实服复验、G468 分享和分页、G469 OpenAPI 命令字段的原始停点。 [第二次恢复收口](https://github.com/tianszpochika-cmd/PhraseStar/blob/837f6890/docs/takeover/mobile-figma-20261103/RESERVE-CLOSE-20261108-2.md)
- **12 月 11 日四端测试基线**　当时四端应用 Node 测试共 1,046 项，通过 1,035，失败 11。抽取涉及的 9 个测试文件及依赖，从原始 `b714ef84` 解出后复现了同样的失败。11 项在后续两轮修复并复跑。 [学员 Web 七项修复](#学员-web-七项测试修复复验) · [后台与移动协议文档修复](#四端全量测试复验)
- **现阶段待核**　在当前构建继续核对「一道阅读/语法 → 反馈 → 错题 → 复习/报告」、今日任务完成写入和内容回滚。在线部署、真机和正式协议保留独立验收。

四端测试的复跑命令在仓库根目录执行。

```sh
node scripts/dev/run-node-tests.mjs \
  apps/official-site/tests apps/learner-web/tests apps/mobile/tests apps/admin-web/tests
```
