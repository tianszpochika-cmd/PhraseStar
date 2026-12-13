# 语学星 R5 第二步修订复验

2026-12-12　`R5-ebda2634be18`　开发自测通过，等待项目规划独立复核。上轮独立复核对象为 `R5-ef0e2a2cbc3b`。两个候选均以 dev `29c7b244710383af3f3473a0d70b7869a348cdcc` 为基线，来自未提交工作区。没有推送、生产变更或第三步操作。

## 复验入口

- R5 只绑定本机 HTTPS。[官网](https://127.0.0.1:18192/)　[学习 Web](https://127.0.0.1:18190/login)　[移动 H5](https://127.0.0.1:18193/#/pages/login/login)　[管理后台](https://127.0.0.1:18191/login)
- 在本机打开 `~/.local/share/phrasestar-r5/R5-打开四端.command`。启动器为测试证书固定公钥，使用单独的浏览器目录。凭据仅在同目录 `private/R5测试账号.txt` 和 `private/UX复核账号.txt` 领取。四端复核图册、原图、脚本、关联表和测试日志见 `revision-ux/`。
- 在 `~/.local/share/phrasestar-r5` 运行 `./r5 status`、`./r5 health` 或 `./r5 open`。需要启停时用 `./r5 stop` 和 `./r5 start`，保留合成数据卷。`version.txt` 标识当前候选。`revision-ux/prior` 保留上一版前端包、版本和本机交接。第 1 步原版仍在 18180 至 18183，禁止混用这两套数据。
- 本轮相对上一候选改动 64 个源码、契约与测试文件。相对 dev 共 114 个，见 `revision-ux/evidence/revision-files.txt` 和 `changed.json`。业务追溯沿用[原 R1 逐页表及需求映射](README.md#r1-与需求追溯)。官网和账号对应 R1-001 至 017，学习与报告对应 R1-018 至 069，后台治理对应 R1-070 至 115。原签收及基线 CI 不能替代本次独立复核。

## 逐项结果

下表为本机自测通过的具体路径。设计编号来自原复核问题清单，范围仅限实际操作。`复核差量.csv` 保留原 870 个画面的分级和对应实现，未对 5,936 个热区逐个实点，也未按原型数量计算通过率。

|问题与参考画面|实现及数据归属|实际验证|本机证据|
|---|---|---|---|
|UX-01 H5 首词触点<br>mobile-003|StudyDesk · H5 首页|错误后改对，直接点按钮中心进入语法第一题。320×690、375×812、390×844、430×932 和 820×1180 均通过，390 宽中心 y=744，滚动量为 0。另点成长，底栏有效。|`01-touch.json`、`01-center-390.png`、`01-center-320.png`|
|UX-02 今日任务与额外练习<br>web-024 mobile-022 web-005 mobile-005 official-159|HomePage、home、today、StudyDesk · Learning / Assessment|新注册成人完成同意和定级。首词与三题首次均判 FULL，额外练习 3/3 时今日为 0/3，仍列出三项词汇。复盘直达第一项，重复请求只记一次。H5 读回 1/3，再交替完成余下两项，两端均读回 3/3。|`02-exact.json`、`02-enroll.json`、`02-exact-after-extra.png`|
|UX-03 按选择讲解与换题<br>web-017 mobile-015 web-019 mobile-018|StudyDesk、study-round · Content / Assessment|go、going、there be、时间介词均核对所选项、正确句和具体原因。三道同类题分别答错再改对，逐题返回，首次成绩不变。练习以内容版本与题号匹配。无同类题时只标原题重练。|`study-flow.json`、`web-03-go.png`、`h5-03-going.png`|
|UX-04 题目回查依据<br>web-041 mobile-054 web-093 mobile-101|StudyDesk、B3ReadingQuestion · Content|两端从第二段打开测验。第一题选 Before lunch 后回到第 1 段，第二题回到第 2 段。证据临时高亮，回到原题时保留选项。续读仍在第 2 段，大字、译文和词组开关保留。|`study-flow.json`、`web-04-proof-1.png`、`h5-04-proof-2.png`|
|UX-05 分享确认与访客<br>web-098 mobile-106 web-101 mobile-109|PublicReportSummary、报告和访客页 · Learning|日报、周报在两端比较签发前和匿名访客的区间、指标、有效时长与建议。说明持链可见及撤销，取消签发、取消撤销、正式撤销和访客失效均实测。无记录时不签发。|`05-share.json`、`web-05-adult-daily-preview.png`、`web-05-adult-daily-guest.png`|
|UX-06 发布版本对比<br>admin-010 admin-011 admin-040 admin-049|AdminReleasePanel、PublicationDiff、ContentReleaseStudio · Content|教研查看未保存编辑。发布人分别核对首发与目录 v1 对已双审 v2，查看目录位置、受众和同步后果。放大、确认、勾选与取消勾选、退出返回均通过。保留 v1 与批准稿，不实际替换。|`admin-combo.json`、`06-draft.png`、`06-first.png`|
|UX-07 刷新恢复与续读<br>web-106 mobile-114 web-030 mobile-042|StudyEntry、StudyDesk、课程和阅读页 · Assessment / Content|两端硬刷新后读回语法 3/3、阅读 2/2 和已读完。首页、对应版本书架条目、阅读入口可回到第二段。已提交成绩来自服务端，段落偏好按账号、文章和版本保存在本机。|`07-10-11.json`、`web-07-after.png`、`h5-07-after.png`|
|UX-08 官网时长回退<br>official-006 official-007 official-008 official-009 official-048|start、AuthLayout、OnboardingPage · IAM / Learner|5、15、30、45 分钟的注册、登录与浏览器返回共八条路径均保留选择。新用户 45 分钟到达目标页。已保存 45 分钟的账号从 5 分钟建议登录后仍为 45，未写目标。|`08-13.json`、`08-saved-13-filter.json`、`08-register-45.png`|
|UX-09 品牌原图和字标<br>mobile-024 mobile-030 official-066|MobilePageHeader、H5 登录与首页、Web 学习设置|四份 Logo 与批准 PNG 逐字节一致。H5 实测 390 亮色、320 暗色和 375 高对比的登录、首页与练习。Web 验证成人确认、目标和 390 宽深浅色学习设置的字标。|`09-brand.json`、`09-web.json`、`09-practice-dark.png`|
|UX-10 复盘到日报再返回<br>mobile-021 mobile-106 web-023|StudyDesk、B2ReportPage、b10-report · Learning|两端从复盘直达日报，取消分享预览可回到原复盘、选第二题回练。H5 错题本仍可直接切换，不再抢占日报。Web 复盘有原词回看。|`07-10-11.json`、`h5-10-daily.png`、`web-10-preview.png`|
|UX-11 回看原词<br>web-007 mobile-026 web-008 mobile-050|StudyEntry、StudyDesk、词汇页 · Content / Assessment|从首页和词汇入口均能回看已学的 lunch，翻卡看释义与例句。观察到零次计分写入。另列有计分说明的到期复习入口。|`07-10-11.json`、`web-11-vocab.png`、`h5-11-vocab.png`|
|UX-12 断网与未确认提交<br>web-061 web-062 mobile-012 mobile-016|StudyDesk、StudyEntry、study-round、B10AssessmentJdbcController · Assessment|两端均做当场断网核对、稍后从今天页核对、服务端写入后中断回包、提交前断网并刷新。另关标签页再开。十次核对各一条答卷，已写入时零次重交，另一账号查得零条。|`12.json`、`12-tab.json`、`h5-12-lost-uncertain.png`|
|UX-13 试学与课程路径<br>official-003 official-012 official-023 official-024|Hero、TrialLink、课程、会员与帮助 · 官网|1440 和 390 宽度测试两句的错选、解释、改选和换句。浏览六类预览，词汇筛选与搜索从详情返回仍在。会员和帮助说明试学不计入正式进度，可返回试学。|`official.json`、`08-saved-13-filter.json`、`13-read-390.png`|
|UX-14 后台恢复与权限<br>admin-006 admin-024 admin-025 admin-026|RecoveryActivity、AdminRecoveryView、工作台 · Workflow / IAM|申请人与复核人分别从自己的列表继续，查询、断网保留结果、重试、清空、往返、刷新和取消均验证。按一条一页读两项，无重复。无权限账号 403，错误游标与超限 400。未执行审批或补偿。|`admin-combo.json`、`14-pages.json`、`14-recovery-desk.png`|

## 事实来源和恢复边界

- 学习首页和今天页读取 Learning 排期与完成回执。试学不写正式进度。复核账号中，45 分钟首课账号保留了加练与读完记录，另有同日已完成全部任务的账号和空记录账号。到期数随学习日变化。官网提供建议时长，已保存目标优先。成人资格、三项同意与身份仍由服务端核验。
- Assessment 经网关新增 `GET /api/v1/assessment/study-rounds`，需要 `assessment.session.read`、成人资格、有效同意和本人身份。读回已判分单题的首次与最近结果，按内容编码、版本、题号筛选。历史摘要最多 200 条。核对丢包使用原 submissionId。浏览器待确认索引仅保存题目标识和不透明请求号，未提交的选择只在内存中。关页后如查无回执，需重新选择并沿用原幂等键。清除浏览器数据或换设备后，本机待确认索引与阅读偏好不会迁移。
- R5 测试副本新增 8 份经过双审、发布和阅读绑定的合成讲解。`coach.<版本>.<题号>` 的讲解还要核对原句，首层语法可绑定一道同类题。`B3ReadingQuestion.evidenceBlockId` 指向同一版本文章内的段落。本轮给隔离库的两道阅读题补了定位元数据。其他内容未配讲解、同类题或段落时只提供已有提示、原题重练或未关联说明。未对全部课程回填，未改变判分规则。
- 分享仅使用公开摘要字段。样本含 READY 及 NEVER_STUDIED 两类，未穷举跨日、历史不完整或自然过期状态。撤销后匿名重读已验证。R5 库本轮收尾时共 18 条分享，已全部撤销。
- Content 工作台区分编辑差异、目录已发布版本、历史发布标识和新候选。用 `uat-publish` 核对首发，用 `r5-check-mxk8osh9` 核对线上 v1 和已双审 v2。只到确认后取消。Workflow 经网关新增 `GET /api/v1/admin/recovery/recoveries`。列表与游标按当前申请人或授权复核人过滤，服务端校验读权限，不返回原因或执行详情。两条恢复申请仍待独立复核。没有开启简审、实际补偿、强制下架或提前触发远期排期。
- 本轮接口和网关精确差量先更新 OpenAPI 与生成类型，再实现服务和客户端。无数据库表变更。保留原版权、流程、角色和内容可用性校验。旧版测试卷、备份、镜像及独立复核材料未覆盖。候选用单独的服务镜像和四个已登记预览端口。

## 验证记录

|范围|本轮结果|本机日志或回执|
|---|---|---|
|契约、类型、构建|校验、合并、生成一致性、网关策略、四应用与共享包类型检查通过。四端构建并装载成功。|`evidence/validation.txt`、`evidence/bundles.json`|
|前端及专项|应用 1,057 通过，R5 专项 15 通过。P1R 1,502 通过。|`logs/final-frontend.log`、`logs/final-r5.log`、`logs/p1r2.log`|
|Java 25|Content 328 通过、6 跳过，Assessment 207 通过、7 跳过，Workflow 81 通过、13 跳过，Gateway 119 通过。合计 735 通过、26 跳过、0 失败。|`logs/java-final.log`|
|Chrome|官网 20 组，学习与后台巡检 42 组，另测学习入口、暗色及键盘 14 组。触点使用 Chrome 触屏模拟。逐项交互证据另列。|`evidence/official.json`、`sweep.json`、`entries.json`、`launch.json`|
|隔离复核|21 个 R5 容器、15 个健康服务和 4 个 TLS 入口。第 1 步 24 个容器独立运行，原始备份摘要一致。|`evidence/version.json`、`health-r5.txt`、`health-baseline.txt`|

首次回归发现恢复清单缺少游标分页，修正契约、查询与分页交互后全量复测通过。密集重载时有一次 IAM 429，保留限流，独立重测的 8 个恢复场景与 2 个关闭标签页场景均通过。浏览器未模拟接口成功，丢包演练只中断已经由真实服务处理的 HTTP 响应。

## 仍待独立核验

App 原生真机、安装态 PWA、屏幕阅读器、所有主题和四级画质的排列、所有角色与流程组合、全量截图逐像素比对均未覆盖。实际大范围发布、简审切换和补偿执行没有纳入这次自测。尚未独立签收本次工作区，也未对其运行远端 CI。

在仓库可复跑 `node --test tests/r5/study.test.mjs`、`pnpm test:p1r` 和 `mvn -B -T 2 -pl services/api-gateway,services/workflow-service,services/assessment-service,services/content-service test`。本机 `bash ~/.local/share/phrasestar-r5/revision-ux/bin/validate` 覆盖契约、类型和应用回归。请勿重放一次性的账号、建稿与种子脚本。
