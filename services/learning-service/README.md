# learning-service

B10-LRN-001 的代码层切片，面向 Java 25 + Spring Boot 4.1.x 目标运行时。该服务只拥有学习事实：

- `learning_plan`、`learning_task`、`learning_progress`
- `srs_state`、`review_event`、`mastery_projection`
- `idempotency_record`、`outbox_event`

Learner 与 content 的数据只能通过 `LearnerTargetPort`、`PublishedContentPort` 等只读 port/contract 进入；本服务不跨服务读表、不维护题库或用户主表。`LearningAccessPolicy` 对 tenant、owner、phase、consent、role、permission 和客户端伪造 authority 默认拒绝。

当前代码切片包含：

- 计划创建/恢复、唯一 planning key、任务状态迁移和单调进度；
- `SM2_Q03_V1`、本地日历时区排程、复习队列和重复写幂等；
- assessment evidence 到 `mastery_projection` 的规则投影与事件 replay 去重；
- 内存 fact-store 作为纯 Java 测试夹具，以及 `LearningDomainSmoke`。

## L11 本地课程排程

参见 R1-030…042、R1-054、BC-027/029/055/056、IC-015…021。普通环境沿用定级内容计划。
在 `local-real` 且没有 `prod` 和 `production` 的环境下，content 与 learning 同时启用
`CONTENT_CURRICULUM_LOCAL_ENABLED=true` 后，学习端读取当前获准的课程主练习。
定级版本用报告的 `placementVersionId` 校验，开练使用课程自己的 `practiceRef`。
V19 给 `learning_verified_practice` 增加可空的题目标识、维度和客观结果。
V21 为新结算的词汇状态及其复习记录保存 `SM2_Q03_V1`，并在同一事务保留进度变更前后的
阶段、EF、间隔、重复次数、遗忘次数、状态版本及服务端时区和到期时间。历史行保持原样。
实际课程使用已核验的 FULL 与 ZERO 分别记 3 和 0。旧的 `GUESSED` 分支另有回到学习阶段的测试约束，
与学习规则第 6.3 节对质量 2 的通用推导不同，该分支不参与本地课程客观作答。

队列读操作无副作用。开练后保留题目、版本、会话和结算键，已撤下的内容不再派发。
按课程顺序和水平分组，同一课内按目标及前几天的错题情况先安排薄弱技能。
复习只取到期词汇，语法和阅读通过已核验的练习事实推进。JDBC 默认按每项预估 5 分钟
执行，复习占比按整项取整，最短计划允许一个到期词汇。下文另列可开启的按分钟预算实验。

### 合成账号的连续日回归

1. 基础服务运行时，在仓库根目录执行 `node scripts/dev/local-curriculum-fixtures.mjs --prepare`。
   使用 `--prepare-30-45` 可另建 30/45 分钟组，两个分组不共用账号或时钟目录。
   仅新建两个合成账号，完成成人资格、样例协议和目标设置。记下输出的 run 和目录。
2. 在上述课程开关的基础上，只对 learning 进程设置 `LEARNING_CURRICULUM_CLOCK_ENABLED=true`
   及 `LEARNING_CURRICULUM_CLOCK_DIRECTORY` 为输出的绝对目录，按本地指南重启。
   启动时从私有目录的 `owners.txt` 加载两名主体的摘要。只有这两名主体的排程、练习、
   SRS 和学习报告观察时间读取 `day.txt`，只接受 0 到 89 的递增偏移。IAM、测评及机器时钟保持实际时间。
3. 发布独立的本地合成课程后，执行
   `node scripts/dev/local-curriculum-browser.mjs <run> 1 --place`。
   定级和建计划走本地 API，Web 与 H5 分别登录、开练、跨端恢复和作答，脚本按主体在学习库对账。
   再执行 `node scripts/dev/local-curriculum-browser.mjs <run> 90`，也可依次将目标日设为 14、30、90。
   资源充足时可加 `--parallel-fixtures`，仅并行不同账号，同一账号保持操作顺序。
   脚本按网关限流响应头控制节奏，遇到失败保留进度，先核对异常再从同一目标日重跑。
   断点保存在私有目录的 `verified-days.json`，完成中断的当天后才继续下一天。
   在完整日结束后执行 `node scripts/dev/local-curriculum-audit.mjs <run>`。
   该脚本只取这两个账号的计划、结算和复习事实，独立重算 SM-2 到期时间，核对当日日报及所在周的活动数和正确率。
   对 30/45 分钟的新组还要求每一条词汇复习都有 V21 的版本、间隔及日期依据。
   运行窗口内避免跨过实际北京时间零点。结束后移除时钟配置并按本地指南重启，勿把测试账号当作自然日样本。
4. 独立 JDBC 验证要求一个全新、空的本机 13306 测试库，名字匹配
   `learning_curriculum_test_[0-9a-f]{16}`。在当前进程中设置 `LEARNING_CURRICULUM_TEST_SCHEMA`、
   `LEARNING_CURRICULUM_TEST_USER`、`LEARNING_CURRICULUM_TEST_PASSWORD`，账号仅获此库权限。
   运行 `mvn -f services/learning-service/pom.xml test '-Dtest=CurriculumPracticeJdbcTest' '-Dlearning.curriculum.integration=true'`。
   用例使用模拟 HTTP 上游，真实 MySQL，保留测试数据。

### L12-02 当场修复和延迟复测

- 在同一受控课程环境开启 `LEARNING_LOCAL_REPAIR_DELAY_ENABLED=true` 后，BC-048/051 通过已有
  `practice/repair` 开练和结算。V22 使用 `repair_context_json` 保存源题、变式、版本、规则与日历，
  `repair_outcome_json` 保存状态及日期。两个字段只写入新 REPAIR 记录。
  历史修复缺少日期证据时不安排复测。未建计划的用户可沿用当场修复，不能从客户端指定学习日。
- 首次通过按快照时区寻找下一个学习日。D1 通过后，从实际通过日期起加 7 日，再滚至配置的学习日。
  只有在同一内容版本上获得三个不同当地日期的有效通过证据才完成本轮。失败重新开放。
  延迟复测与同源 SRS 争用一个任务位置，优先恢复已开始的练习，之后选择到期复测，保留原 SRS 日期。
- 另建 `node scripts/dev/local-curriculum-fixtures.mjs --prepare-repair` 的两名新账号，设置
  `LEARNING_REPAIR_CLOCK_ENABLED=true` 和 `LEARNING_REPAIR_CLOCK_DIRECTORY`。两组白名单及偏移文件必须分离。
  重启后运行 `node scripts/dev/local-curriculum-repair.mjs <run>`，覆盖隔日学习、迟做、重复提交、
  提前提交、其他账号、错误重开和同一原题变式去重。此命令使用真实网关和受控日历。
  完成后用 `node scripts/dev/local-curriculum-browser.mjs <run> --read-repairs` 在 Web/H5 分别登录两名学员，
  对比同一原题、D7 修复状态、完成标签与操作入口。该模式不开放新的练习写请求。

### C4 在现有档位上的兼容设计

默认的 5 分钟整项版用于回归对照。每课五词、一组语法及一组阅读，新词还会反复进入 SRS。
单槽计划有到期词汇时无法同时安排新学，不能据此声明完整满足 C4。

分钟模式由服务端给每个候选保存版本化 `estimatedMinutes`，区分首次学习、短复习及完整阅读，
同时保留估时来源、版本、候选摘要、已完成槽位及压制原因。禁止使用客户端时长或把估时写成学习时长。
按 [学习引擎 §4.7](../../docs/06-design/v2-980plus/phase1-business-operation/04-学习机制与学习引擎规则.md)
先留恢复项，依次装入 D1/D7、到期 SRS 和补救，再分配目标与轮换。正常档复习、目标、轮换的分钟数
分别为 2/2/1、6/6/3、12/12/6、18/18/9，未用复习预算仅在没有剩余到期项时流转。
超过正常复习预算两倍才进入积压保护，按 70%/20% 向上取整，剩余归轮换，保留缺少轻量目标和超窗提示。
在受控环境运行 `node scripts/dev/local-curriculum-fixtures.mjs --prepare-minutes` 及
`node scripts/dev/local-curriculum-fixtures.mjs --prepare-minutes-30-45` 创建两对新账号。
保持原实验账号不动，设置 `LEARNING_LOCAL_MINUTE_BUDGET_ENABLED=true`，
主时钟目录改为新 5/15 组，另设 `LEARNING_EXTENDED_CLOCK_ENABLED=true` 与
`LEARNING_EXTENDED_CLOCK_DIRECTORY` 为新 30/45 组目录。按前文要求配置其余开关及重启。

对两组分别执行以下命令。仅第一次使用 `--place` 建立定级和计划。
脚本通过专属标记区分两类夹具，避免将旧档当成分钟模式，或反向误用。

```powershell
node scripts/dev/local-curriculum-browser.mjs <run> 1 --place --minute-budget
node scripts/dev/local-curriculum-audit.mjs <run>
node scripts/dev/local-curriculum-browser.mjs <run> 7 --minute-budget
node scripts/dev/local-curriculum-audit.mjs <run>
node scripts/dev/local-curriculum-browser.mjs <run> 14 --minute-budget
node scripts/dev/local-curriculum-audit.mjs <run>
# 受管重启后先读回第 14 日，不推进时钟，不开放学习写入
node scripts/dev/local-curriculum-browser.mjs <run> 14 --minute-budget --read-boundary
node scripts/dev/local-curriculum-audit.mjs <run>
node scripts/dev/local-curriculum-browser.mjs <run> 15 --minute-budget --probe-vocabulary
node scripts/dev/local-curriculum-audit.mjs <run>
node scripts/dev/local-curriculum-browser.mjs <run> 16 --minute-budget --probe-vocabulary
node scripts/dev/local-curriculum-audit.mjs <run>
node scripts/dev/local-curriculum-browser.mjs <run> 30 --minute-budget
node scripts/dev/local-curriculum-audit.mjs <run>
node scripts/dev/local-curriculum-browser.mjs <run> 60 --minute-budget
node scripts/dev/local-curriculum-audit.mjs <run>
node scripts/dev/local-curriculum-browser.mjs <run> 90 --minute-budget
node scripts/dev/local-curriculum-audit.mjs <run>
```

检查包括每日两端显示的预估、每次完成后的可用预算、V25 计划快照摘要和选择项与结算对应、
同日复习和目标项、顺延与原有 SRS 证据。预算栏显示当天任务预计总量与尚待完成任务的预估，
不将预留但尚未分配的时间算作任务。旧整项回归仍按原断言执行。

两组依次运行，每阶段通过后再推进。遇到中断先排查错误，再按原目标日重试，保留已完成记录。
同一目录只运行一个浏览器进程。阶段内若需重启，将运行编号写入本组目录内的
`pause-after-day.txt`，等到输出 `PAUSED`，将该文件清空后再运行。浏览器检查会将请求分类状态、
首字节耗时、起止进度及异常计数写入目录的 `browser-*.json`，不记录凭据、题目或响应正文。

只在从未启动计时的分钟验收账号上，可额外执行
`node scripts/dev/local-curriculum-audit.mjs <run> --monthly --split-after=14`。
脚本在第 14 天之后按前后两段分别汇总任务与预算，再逐月对照学习库事实、日序列和月报告。
该场景的计时信号应为零，另有独立账号核实真实计时。

时延审计可用 `node scripts/dev/local-curriculum-timing.mjs <run> 60 <session-uuid> …` 读取
本轮已落盘的浏览器分段记录。学习日上限可为 14、30、60 或 90。受管会话编号可省略，提供时仅抽取
该会话全服务的上游分类告警，未按时间戳推断对应账号。结果保存在本轮 `timing-*.json`，可通过
`node --test scripts/dev/local-curriculum-timing.test.mjs` 复核统计方法。

时长单位为毫秒，取 Playwright 的 `responseStart`，不含页面渲染、预检或回答耗时。成功分段、
中断分段和重启读回分别记录。老导出按端和操作保存分位数，不支持合并后重算。只有完整单日中
实际答题端的尝试和结算请求可按档位单独列出。较新导出还在每个学习日按档、端和操作保存成功
响应时延的频次表。没有浏览器时延记录的日期仍可做业务对账，不计为时延样本或零失败。

`--probe-vocabulary` 仅在跨端检查日的首项为到期词汇时启用。另端从词汇页恢复同一道题，
核对旧批次空任务标识、学习者、同一 Assessment 会话和完成凭据。两个入口都必须有对应写权限。
提交前后各检查一次 MySQL，确认同一词汇版本只有一份任务、一次结算。若检查日没有到期词汇，
该日不会计入跨入口样本，以 `webVocabularyResumes` 和 `h5VocabularyResumes` 实际计数为准。

在新 5/15 分钟组停留于第 14、30 或 90 日时，可运行
`node scripts/dev/local-report-share-browser.mjs <run>`。脚本签发和撤销两份本机合成日报分享，
核对另一主体不能撤销、匿名 Web/H5 切换链接、重读、最小字段和撤销后的空载荷。缓存恢复一项
使用浏览器 `pageshow` 事件触发，匿名请求均走真实网关。分享不外发。七天有效期边界由
`node scripts/dev/isolated-mysql-suites.mjs --isolated learning` 的独立 MySQL 和仅测试构造器
注入的 UTC 时钟核实，运行栈的到期时间仍取真实时钟。

### ADR-0037 到期复测事件实验

实验代码在 `localreview` 包，未注册为默认 Spring 组件。V24 单独保存实验 Outbox。
只接受运行编号匹配的全新测试库和本次随机合成主体，检查最新 V22 轮次、到期时刻和资格。
只有通知域回传明确同意、偏好启用且不在免打扰时间，才按队列版本幂等写入。
收到 Kafka 确认后才标记已发布。旧 `learning_runtime_outbox_event` 和 `learning_outbox_event`
不属于本实验的输入。

复现命令、依赖、测试边界及实验退出方式见
[通知服务的隔离实验](../notification-service/README.md#adr-0037-隔离站内提醒)。

## 纯 Java 验证

在仓库根目录执行：

```powershell
$out = 'services/learning-service/.compile-check'
New-Item -ItemType Directory -Force $out | Out-Null
$files = @(rg --files services/learning-service/src/main/java services/learning-service/src/test/java |
  Where-Object { $_ -notmatch 'LearningServiceApplication\.java|[\\/]config[\\/]' })
javac --release 24 -encoding UTF-8 -d $out $files
java -cp $out com.englishflow.learning.LearningDomainSmoke
```

验证结果应为 `learning-service B10-LRN-001 smoke: PASS`。这项 smoke 不覆盖 Spring、MySQL、Kafka、Gateway、JWT 或生产部署。
