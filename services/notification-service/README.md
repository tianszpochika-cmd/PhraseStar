# notification-service

`V2-B11-INF-002` 的独立通知、投递、离线同步和恢复边界。目标运行时为 Java 25 + Spring Boot 4.1.1，固定本地端口 `18093`（可由 `NOTIFICATION_SERVICE_PORT` 覆盖，但端口登记由仓库配置统一管理）。服务不继承 `core-api`，不跨服务写表，Phase 1 不启用 AI。

## ADR-0037 隔离站内提醒

这是 [ADR-0037](../../docs/10-decisions/0037-local-review-due.md) 的本机合成数据实验。
[实验契约](../../packages/contracts/local-review/README.md) 保持独立。正式事件目录、共享消费组和现有业务库均不作为输入。

在仓库根目录运行以下命令。需要本地 Docker Desktop 中已启动的项目 MySQL 和 Kafka、Java 25、
Maven 已缓存的依赖、Node 和带 `jsonschema` 的 Python。

```powershell
node scripts/contracts/local-review-check.mjs
node --test tests/p1r/outbox-local-records.test.mjs tests/p1r/subject-data-owners.test.mjs
node scripts/dev/local-review-experiment.mjs
```

每次执行生成一个新的运行编号。入口检查本机 Docker 上下文、容器归属和固定端口，
创建两个仅限此轮的空测试库、两个按库授权的临时账号和一个空 Kafka 主题。测试进程只分配
`local.phrasestar.review.<run>` 的唯一分区，使用 `local.phrasestar.notify.<run>`，
不会订阅已有主题或启用共享 relay。测试结束锁定两个临时账号，保留测试库和主题用于核查。
该主题的合成消息按一小时保留策略过期。没有后台实验进程需要手动关闭。

验证内容包含未到期、无同意、未开启偏好、免打扰、重复排程、发布失败、越权消费、篡改、
不可用后重试、消费事务回滚、已读前授权撤回、重新同意不复活旧消息、内容撤下、轮次变化及重放。
通过标志为 `REVIEW_OK`，包含投递条数、重放条数、落库消息数与撤回后的可见数。
V9 保存实验收据，消息由原有可信事件服务和 JDBC 存储写入。撤回时保留审计事实。

真实验证的范围包括 MySQL、Kafka、模板入箱、授权记录变更和隔离查询。
资格与权利回调、服务身份和 V22 原始输入是测试夹具，两服务核验用同进程 JSON 适配。
此实验不提供正式 HTTP 入口、外部推送或面向学员的授权开关，未验生产身份、死信和故障恢复。

### 专用合成账号联调

另一种运行方式使用真实网关、两端消息页面和专用测试账号。先在普通本机环境执行
`node scripts/dev/local-curriculum-fixtures.mjs --prepare-repair`，再运行
`node scripts/dev/local-review-topics.mjs <run>`。后一命令只对这组新账号各建一个空主题，
将随机标记写入私有目录。禁止借用既有 Kafka 主题或消费组。

按学习服务 README 设置复测时钟、课程和延迟复测开关。两服务另需
`LOCAL_REVIEW_REMINDERS_ENABLED=true`、`LOCAL_REVIEW_DELIVERY_ENABLED=true` 和同一份
`LEARNING_REPAIR_CLOCK_DIRECTORY`。Web 与 H5 仅开发环境可通过
`VITE_LOCAL_REVIEW_REMINDERS=1` 加载试用入口。按本地开发指南重新启动后执行：

```powershell
node scripts/dev/local-curriculum-repair.mjs <run> --until-first-due
node scripts/dev/local-curriculum-browser.mjs <run> --reminders
node scripts/dev/local-curriculum-repair.mjs <run> --until-second-due
node scripts/dev/local-curriculum-browser.mjs <run> --second-reminder
node scripts/dev/local-review-audit.mjs <run>
```

第一条命令仅对新合成账号设置 REVIEW/IN_APP 偏好、定级与当场修复，并停在首次到期。
明确授权是另外的步骤。第二条在 Web 消息页操作授权，H5 设置页检查站内消息和已读，最后撤回。
第三、四条依另一位学员的日历到达复测日，重复同一回归。最后一条只读核对两个合成主体的
发件箱、消费位置、投递回执和消息状态。本轮授权已撤回后不要复用同一轮次重新发消息。
已知 H5 设置页另行查询当前账号注销和数据导出。合成账号没有记录时，两条可选请求按契约返回
404，脚本独立预检这两个空态并验证页面未显示读取错误。
V10 将这项授权与普通渠道同意分开，V11 保存刷新幂等回执和已持久化的消费位置。
授权后进入页面会刷新，停留在关闭的应用外不会自行推送。刷新只核对当前用户，
沿用服务端验证过的用户令牌在本机内部读回真实到期状态。令牌不会写入 Kafka。
仅限测试账号，不能当作生产服务身份认证、独立后台定时任务或外部推送渠道验收。

## 责任边界

- `NotificationApplicationService`：通知偏好、模板引用/安全正文、消息、投递 attempt、幂等键、失败重试和 DLQ 转移。
- `OfflineSyncApplicationService`：以 `clientEventId + tenant + principal + device` 去重；以 `clientSeq` 保证设备游标连续；以向量时钟和 `baseVersion` 显式返回冲突，不静默覆盖。
- `WorkflowPort`：Saga、定时重试、补偿、DLQ、人工恢复 seam。当前为 `InMemoryWorkflowPort`，后续可替换为 `workflow-service/job-runner` 适配器。
- `OutboxEventPort`：当前为内存 outbox；事件只携带 ID、版本、状态和安全引用，不携带原始音频、答案、token、媒体包或任意 payload。
- `InMemoryOfflineSyncStore`：带 `STORAGE_FULL`、`PERMISSION_DENIED`、`NETWORK_UNAVAILABLE` 故障注入，验证恢复路径；生产实现应使用本服务独立 schema + Outbox + Kafka/Workflow。

HTTP 入口位于 `/internal/v1/notifications/**` 和 `/internal/v1/sync/**`。业务请求要求已验证 JWT；tenant、principal、device 和权限从 JWT 解析，客户端提交的 owner 字段不被信任。资源服务器开关默认关闭时，业务请求仍不会匿名放行；生产环境必须由 IAM/JWT 部署门禁启用 issuer/JWKS。

## 纯 Java smoke

smoke 使用 `--release 24`，只验证不依赖 Spring 的领域/应用层；服务 POM 仍固定 Java 25 和 Spring Boot 4.1.1。

```powershell
$out = 'services/notification-service/.compile-check'
New-Item -ItemType Directory -Force $out | Out-Null
$files = @(rg --files services/notification-service/src/main/java services/notification-service/src/test/java |
  Where-Object { $_ -notmatch 'adapter[\\/]http' -and $_ -notmatch '[\\/]config[\\/]' -and $_ -notmatch 'NotificationServiceApplication\\.java' })
javac --release 24 -encoding UTF-8 -d $out $files
java -cp $out com.englishflow.notification.NotificationServiceSmoke
```

预期输出：`notification-service B11-INF-002 smoke: PASS`。这项验证不等同于 Java 25/Maven、MySQL、Kafka、推送供应商、Gateway、JWT 或真实设备运行态验收。
