# 运行与验证证据索引

本目录保存按日期、批次和运行环境形成的验证快照，不是需求、架构或当前配置的事实源。旧快照中的 Java 版本、依赖数量、认证方案、端口状态、契约计数和测试结果只说明当次运行，不得覆盖当前代码与配置。

开发和接手先看[项目状态](../STATUS.md)。本目录常用的几份：

- [本地开发指南](local-development.md)：启动、端口和测试。
- [2026-10-06 本机环境验证](local-environment-verification-2026-10-06.md)：只说明当次环境和测试范围。
- [线上发布门禁记录](sjc-release-gate-2026-12-11.md)与[单机预发布手册](clyunedev-single-host-pre-release-runbook.md)：部署前阅读。
- `b*-validation.md` 等历史快照只作复用和审计，不构成开工队列。

带具体日期、runId 或 B 编号的报告应保持可审计，不为追随新口径而改写历史结果。若其中含已废弃的外部认证、五项必需依赖、旧契约计数或旧页面旅程，只能按历史快照解释；新开发和新验收必须引用当前权威入口。

## 当前部署

2026-12-11 已核对 SJC、线上入口、逐服务镜像和健康探针，发布门禁结果见[线上发布门禁记录](sjc-release-gate-2026-12-11.md)。部署前重新核实环境和版本。[单机预发布手册](clyunedev-single-host-pre-release-runbook.md)保留初始环境操作记录，其中旧主机与域名仅供追溯。

## 历史快照清单

以下文件按类型罗列，**仅作可审计的历史记录**，其结论不构成当前状态。带日期的报告保持原样，不随口径更新而改写。

### 批次验证快照（B2–B36 与 G）

[b2-validation.md](b2-validation.md)、[b3-validation.md](b3-validation.md)、[b4-validation.md](b4-validation.md)、[b5-validation.md](b5-validation.md)、[b6-validation.md](b6-validation.md)、[b7-validation.md](b7-validation.md)、[b8-validation.md](b8-validation.md)、[b9-validation.md](b9-validation.md)、[b10-validation.md](b10-validation.md)、[b11-validation.md](b11-validation.md)、[b12-validation.md](b12-validation.md)、[b13-validation.md](b13-validation.md)、[b14-validation.md](b14-validation.md)、[b15-validation.md](b15-validation.md)、[b16-validation.md](b16-validation.md)、[b17-validation.md](b17-validation.md)、[b18-validation.md](b18-validation.md)、[b19-validation.md](b19-validation.md)、[b20-validation.md](b20-validation.md)、[b21-validation.md](b21-validation.md)、[b22-validation.md](b22-validation.md)、[b23-validation.md](b23-validation.md)、[b24-validation.md](b24-validation.md)、[b25-validation.md](b25-validation.md)、[b26-validation.md](b26-validation.md)、[b27-validation.md](b27-validation.md)、[b28-validation.md](b28-validation.md)、[b29-validation.md](b29-validation.md)、[b30-validation.md](b30-validation.md)、[b31-validation.md](b31-validation.md)、[b32-validation.md](b32-validation.md)、[b33-validation.md](b33-validation.md)、[b34-validation.md](b34-validation.md)、[b35-validation.md](b35-validation.md)、[b36-validation.md](b36-validation.md)、[g-gate-validation.md](g-gate-validation.md)。

### 本机与浏览器运行记录

八月至九月的本机与浏览器记录已从工作树移除，可在提交 [`837f6890`](https://github.com/tianszpochika-cmd/PhraseStar/tree/837f6890/docs/07-operations) 查看。

### 主题运行文档（非快照，仍按当时口径解释）

- [local-development.md](local-development.md)：本地开发与启动说明。
- [local-real-10x-fixture.md](local-real-10x-fixture.md)：本机 10x 夹具说明。
- [deployment.md](deployment.md)：部署说明。
- [observability.md](observability.md)：可观测性接入说明。
- [incident-runbook.md](incident-runbook.md)：故障处置手册。
- [analytics-ingress.md](analytics-ingress.md)：分析数据入口说明。
- [b30-b36-evidence-index.md](b30-b36-evidence-index.md)：B30–B36 证据索引。
- [p1r-m1-017-audit-export.md](p1r-m1-017-audit-export.md)：P1R M1-017 审计导出记录。

## 历史资料索引

仅供追溯。当前开发范围和进度见[项目状态](../STATUS.md)。

- [Test 交互/业务链设计债（2026-09-28 clyunedev 实测）](test-ux-debt-2026-09-28.md)
