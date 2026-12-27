# analytics-service

## L17-04 本机合成练习趋势

本机开发入口为 [运营趋势](http://127.0.0.1:18181/dashboard?localMetrics=1)。运行受控体验环境时，两项服务都要开启 `LOCAL_ACTIVITY_METRICS_ENABLED=true`，后台开发服务器开启 `VITE_LOCAL_METRICS=1`。启动器从固定端口表注入 `ANALYTICS_LOCAL_LEARNING_ORIGIN`。两个服务均要求 `local-real`，生产配置无此能力，默认大盘不变。

合成运营身份 `ops-lab` 需要 `admin.dashboard.read` 和 `analytics.read`。普通学员与只有大盘权限的账号无法读取这些指标。后台经网关请求 `GET /api/v1/admin/ops/metrics?metricVersion=local.activity.v1`。可传 `from` 和 `to`，格式为 YYYY-MM-DD，按北京时间包含起止日，最多 120 天。默认查询含今天的最近 14 日。演练按钮从今天起查看 90 个样本日期。

Analytics 校验权限后，仅向固定的本机 Learning 内部接口转发已验证的调用者 JWT。Learning 独立核验权限、租户、账号状态和阶段。它只读已绑定会话的 `TODAY` 合成练习，要求内容编码以 `lab.practice.` 开头且有课程标签。按租户、主体和练习引用关联已接受的计时信号。跨服务只有匿名日汇总，无个人、任务或题目标识。Analytics 复用 `DailyActivityMetrics.Ratio` 检查计数关系，按 B13 指标格式输出，不向正式指标表写入。

| 指标 | 口径 |
|---|---|
| `local.activity.active` | 当日有结算或有效学习时间的不同合成主体数。 |
| `local.activity.opened`、`local.activity.completed_opened` | 当日已开启的练习数，以及其中当日已结算的数量。未取得完整排课快照，不推算计划完成率。 |
| `local.activity.timed`、`local.activity.study_ms` | 拥有有效时长的不同主体数及合并后的总毫秒数。复用 Learning 的 P1_SESSION_V1 规则，按服务器接收时间裁到整秒，跨日切分，重叠区间取并集。没有有效信号时省略时长。 |
| `local.activity.returning_d1`、`local.activity.returning_d7` | 基准日的活跃者中，在指定观察日再次活跃的人数。仅当基准人数大于零且该观察日已过完才提供，分母是基准日活跃人数。 |

记录的 `generatedAt` 为服务端采集时刻。大盘将自然已过日期、今天及加速演练产生的未来日期分开显示。未过完的日期仅展示样本计数，不显示比率。没有记录的日期不补造数据，超出单次 5 万行的本机样本预算则拒绝整个查询。

复核时在仓库根目录运行 `node scripts/dev/local-metrics-audit.mjs`，要求受控体验环境、已有合成学员 `game-qa` 和合成运营身份。脚本在 Learning 库内独立按每人每秒去重，再用匿名计数比对网关与真实后台页面。只将汇总及面板截图保留在 `.runtime/local-metrics/`。另可单跑 `LocalActivityControllerTest` 和 `LocalActivityReaderTest`，覆盖合并时间、回访边界、权限和异常载荷。

## L15 与 L30 本地统计规则

本地规则只处理授权后的匿名化样本，不接受客户端上报，不扩充事件白名单。测试使用 `InMemoryAnalyticsProjectionStore` 与既有查询权限校验。正式采集、授权事件、持久投影、按学习日显示的接口和后台页面尚未接入。当前线上接口的 UTC 序列化边界与本地北京时间统计日不同。

- `StudyIntervals.confirmed` 按单会话的序号重排信号。重复且内容相同的信号只取一次，缺号、改写和倒序时间会拒绝。只计入前台且未暂停的已确认相邻区间，最后一个信号之后不补时。调用方需按主体和会话分组，再提交每个会话的完整信号。
- `StudyIntervals.dailyMillis` 将半开区间裁到北京时间指定日和数据水位之前，按同租户同主体合并多个会话的重叠时间，按毫秒汇总。主体只接受来自受信来源的租户内假名摘要，输出不带个人标识。
- `DailyActivityMetrics.calculate` 需要完整的排课快照和所有来源共同的截止时刻（不含该时刻）。日活计当天有有效学习时长或完成任务的不同主体。完成率按当日安排且当日完成的唯一任务数除以当日安排数。D1 和 D7 按基准日活跃用户中，在对应日期再次活跃的人数占比计算。观察日尚未结束时不生成该项，基数为零时不报百分比。
- 这里的离线投影使用排课快照，含分子、分母计数和摘要水位，重复计算可替换同一投影。独立样例覆盖跨日、迟到、缺失和无权读取。显式启用的本机运营趋势仅按实际开题计数，详见上方说明。

仓库根目录执行 `mvn -B -ntp -f services/analytics-service/pom.xml "-Dtest=StudyIntervalsTest,DailyActivityMetricsTest,AnalyticsMetricsQueryStateTest,AnalyticsPrincipalResolverTest,AnalyticsPrivacyBoundaryTest" test`。

### L16 离线日报、周报和版本更正

从本机练习室主动导出一个或多个匿名会话文件。在仓库根目录用 Java 25 和 Node 20 运行。所有输入都按**同一个匿名试学者**合并，请勿混入不同人的记录。命令不接受账号、权限或学习完成事实，不访问网络和业务库。

```powershell
node scripts/dev/local-study-time.mjs import .runtime/local-practice/clock-web.json .runtime/local-practice/clock-mobile.json
node scripts/dev/local-study-time.mjs show
node --test scripts/dev/local-study-time.test.mjs
```

输入为 `{"version":1,"signals":[{"sequence":1,"at":"2026-12-25T03:00:00.000Z","kind":"START_FOREGROUND"}]}`。一份文件对应一个会话，只有起点不计时。前台间隔超过 15 秒视为缺少确认，整份拒绝。重传相同内容自动去重。明细和封存记录只在本机的 `.runtime/local-study-time/` 保存，不进入 Git。单个文件最多 4 MiB，每次导入最多 100 个，整个样本集最多 32 MiB。

| 命令参数 | 含义 |
|---|---|
| `show [YYYY-MM-DD]` | 北京时间当日和对应周一至周日汇总。封存后显示原值，迟到的数据若改变结果，会标记 `pendingDifference`。未采集分配任务，完成率为空。 |
| `seal YYYY-MM-DD` | 对已经过完、有有效时长的一天写入第 1 版。 |
| `correct YYYY-MM-DD 前版号` | 按当前来源重算。也可附加 `--exclude=会话摘要` 或 `--include=会话摘要`，只对该日排除或重新纳入一个来源。前版号过期或结果不变时拒绝。 |
| `replay YYYY-MM-DD [版号]` | 校验版本摘要和来源，使用当时的时间水位与来源重新计算。省略版号时选最新版。 |

每次封存和更正都新建文件，使用支持硬链接的本地文件系统。摘要用于发现文件变化，不能证明身份或代替正式审计。回访只依据导入的匿名样本。这里的逐日记录不能充当线上学员报告。

## 服务范围

B13-ANL-004 的独立分析 worker 边界。服务只消费 B10/B12 已定义的、脱敏的、版本化集成事件，并在自己的 schema 内维护 receipt、事件 journal、指标 projection 和 recompute job。它不修改领域事实、不读取跨服务表，也不接收客户端提交的 tenant、owner、role 或 metric 事实。

本地默认监听 `127.0.0.1:18098`（固定端口登记名为 `analytics-service`）。登记表里的 18083 是另一条 `analytics-worker`，不是本服务。

## 事件边界

`AnalyticsEventAllowlist` 是唯一事件入口，当前只允许 B10/B12 的 19 个事件：学习/评测、workflow、成长积分、学习社群、通知和榜单刷新事件。订单、支付、原始音频、答案文本、题目文本、自由文本、身份联系方式以及 token/签名等字段会在事件进入 allowlist 之前被拒绝；未知事件和未知字段默认拒绝。

事件必须由受信任的入口提供 `sourceService` 与 `tenantId`，不能从 body 或客户端 header 获取。payload 中如果出现 tenant 标识，必须与入口租户一致。服务保存的 journal 只包含经过 `AnalyticsPrivacyBoundary` 复制和校验的最小聚合字段；不保存 actor identity。

## 可靠性与口径

- receipt 以 `tenant + dedupeKey` 去重，并用 payload hash 检测同键冲突；相同事件重复投递返回 `DUPLICATE_IGNORED`。
- 每个事件映射到固定 `metricId`、维度 allowlist 和 domain metric version，并统一暴露 `analytics.v1` 口径别名。
- projection 的 key 包含 tenant、metric、metric version、日期和受控维度；查询只能使用经过认证的租户范围。
- 查询没有数据时返回 `EMPTY`，存储读写或重算失败时返回 `ERROR`，不会用零值伪装失败。
- recompute/replay 只从 analytics 自有 sanitized journal 重新构建 projection，按租户和日期范围隔离，并保留可替换的持久化 port。

## 代码层入口

- `AnalyticsWorkerService`：严格校验、去重、脱敏 journal 和指标增量投影。
- `AnalyticsQueryPort` / `AnalyticsReplayPort`：为 HTTP、Kafka worker 和后续持久化适配器提供查询与重算 seam。
- `AnalyticsController`：提供受保护的 `/internal/v1/analytics/events`、`/metrics`、`/recompute` 和 `/replay` 边界；JWT 开关默认关闭，接入 IAM JWT 时要求 issuer/JWK 配置。
- `InMemoryAnalyticsProjectionStore`：纯 Java smoke 使用的内存 adapter；生产实现应只替换该 port，不改变领域规则。
- `V1__create_analytics_projection_schema.sql`：仅创建 analytics-owned 表，禁止跨服务 join 或写领域表。

## 验证

在仓库根目录运行纯 Java smoke（需要 JDK 24+；正式 Maven 构建由 Java 25 enforcer 约束）：

```powershell
$out = 'services/analytics-service/.compile-check-b13'
$files = @(rg --files services/analytics-service/src/main/java |
  Where-Object { $_ -notmatch '\\web\\' -and $_ -notmatch '\\security\\' -and
    $_ -notmatch '\\config\\' -and $_ -notmatch 'AnalyticsServiceApplication\.java' })
$files += 'services/analytics-service/tests/smoke/B13AnalyticsSmoke.java'
javac --release 24 -encoding UTF-8 -d $out $files
java -cp $out com.englishflow.analytics.B13AnalyticsSmoke
```

Kafka consumer、真实 MySQL adapter、JWT/JWK、Gateway 路由、OTel exporter 和浏览器/端到端运行验证不在本次代码层 smoke 范围内；它们应在后续集成测试 Gate 中接入，且不得放宽本服务的 allowlist 与隐私边界。
