# ADR-0033　删除账号、数据导出与录音保留的运行方式

2026-12-24，accepted。范围由项目负责人在 [ADR-0032](0032-first-release-scope.md) 补充决定中确认，实现方式由开发在此记录。对应场景 T83，原卡号 R1-102 至 R1-106。

## 背景

[ADR-0014](0014-phase1-runtime-ownership-event-privacy-boundaries.md) 已经定好归属：账号删除属于 `iam-service`，数据导出属于 `learner-service.privacy`，其他服务只处理自己的数据并给回执。M1-017 有契约，但没有实现：删除接口固定返回未开放，导出接口只写一行记录，不产生文件。

## 决定

### 1. 谁来推动

由事实所有者自己推动，不经过 `workflow-service`。`iam-service` 逐个调用各服务删除，`learner-service` 逐个调用各服务导出，调用是同步的，回执就是响应。任务和每个服务的结果都存库，进程重启后接着做。

这样做是因为步骤只有“每个服务做一次，失败就重试”，没有分支，也不需要补偿。M1-017 中供内部推送的执行、回执和恢复接口不实现，契约里保留为 `NOT_RUNTIME_VERIFIED`。

### 2. 各服务处理自己的数据

九个服务有个人数据：learner、learning、assessment、media、notification、gamification、social、commerce、admin-ops。每个服务用清单 `privacy/subject-data.json` 写明自己每张表怎么处理，并提供两个内部接口：

- `POST /internal/v1/privacy/subjects/{subjectId}/erasures`，只接受 `iam-service`；
- `POST /internal/v1/privacy/subjects/{subjectId}/exports`，只接受 `learner-service`。

九份 `SubjectDataConfiguration.java` 内容相同。服务之间不共用代码库，所以各放一份，由 `tests/p1r/subject-data-owners.test.mjs` 保证一致，并检查每张表都在清单里。新增表而不写清单，测试会失败。

`content`、`workflow`、`analytics`、`audit` 不保存能对应到个人的学习数据，不参与。

### 3. 删除账号

1. 学员重新输入密码。密码直接提交到 IAM 的 TLS 入口 `POST /api/v1/auth/reauthentications`，换到一个 5 分钟内有效、只能用一次、只能用于指定操作的凭证。
2. 受理后立即撤销全部会话。
3. 冷静期 168 小时。期间可以登录，只能查看、撤销和导出，不能学习。
4. 到期后账号改为已删除，不能登录。九个服务各删两遍，中间隔 10 分钟，第二遍清掉第一遍执行时还在途中的写入。
5. 全部回执后，IAM 抹掉账号名、密码等识别信息，对外状态为 `ANONYMIZED`。

失败会退避重试，5 次后标为 `RECOVERY_REQUIRED` 并继续重试。账号有未解除的依法保留时，不进入第 4 步。

撤销会话后，已签发的访问令牌在不查实时会话的服务里最多还有效 15 分钟。

### 4. 保留什么

- IAM 保留随机编号、同意记录和删除决定，不含账号名。
- 订单、支付、退款、权益、审计、风险、举报记录，以及内容人员上传的媒体文件，把人的标识换成随机替身后保留。替身不能反推，两遍删除用的也不是同一个。

保留的种类和期限在正式运营前由备案负责人核对。

### 5. 数据导出

`learner-service` 向九个服务和 IAM 收集数据，合成一个 JSON 文件，存在自己的库里。默认 72 小时后失效（`LEARNER_PRIVACY_EXPORT_VALID_FOR`），到期清空文件。每个下载链接只能用一次，5 分钟内有效。

文件不含题目答案、判分规则、哈希和内部租户编号，也不含别人的标识。旧的 `POST /api/v1/privacy/export` 改为返回 410。

### 6. 录音保留

`MEDIA_RECORDING_RETENTION_DAYS` 决定录音保留天数，默认 7，可设 1 到 365。`media-service` 每小时清理一次，先删文件的所有版本，再删记录。删除账号时立即删除录音，不等天数。

首发没有录音功能。以后开放时，导出必须包含录音。

## 没有选的方案

- **经 `workflow-service` 和 Kafka 编排。** 要多维护两组事件和一个状态机，首发得不到额外好处。
- **IAM 直接连各服务的库删除。** 违反数据归属。
- **导出文件放 MinIO。** 需要给 learner-service 新开存储权限。文件只有几百 KB，放库里更简单。单个文件超过 16 MB 时重新评估。

## 影响

- `iam-service` 和 `learner-service` 需要能访问其他服务，地址在各自的 `application.yml` 中配置。
- 密码确认沿用登录的限流和锁定。
- 新增一个保存个人数据的服务时，要写清单，并加到两个编排方的列表里。
