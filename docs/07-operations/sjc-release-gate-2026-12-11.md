# SJC 线上巡检与发布门禁 · 2026-12-11

## 发布门禁

12 月 11 日 11:45–11:48（UTC+8）核查，GitHub `dev` 为 `b714ef84fa7b395b8b74d5dcd3d2ed699962277b`。该提交的 CI 已结束，9 项作业中 8 项通过，`Contracts and data boundaries` 作业的 `pnpm test:p1r` 步骤失败。工作区另有尚未提交的契约、测试、分页和报告分享变更。[GitHub CI 作业](https://github.com/tianszpochika-cmd/PhraseStar/actions/runs/42492958466/job/128769617327)

对当前本机工作区独立执行 `pnpm test:p1r`，1499 项全部通过。这次结果基于本机未提交代码，远端 CI 仍以目标提交的工作流结果为准。

本机另跑该 CI 作业中的 11 项检查命令，9 项通过。`p1r:evidence:check` 报告的 130 条问题均为证据所引用的文件存在未暂存修改。`p1r:fixtures:audit` 在读取 `git ls-files` 时遇到 `ENOBUFS`，文件列表输出约 1.27 MB，超过 Node 同步子进程默认缓冲区；`b714ef84` 的 Git 树文件列表体积相同。 [夹具审计实现](../../scripts/fixtures/p1r-fixtures.mjs)

发布条件为修复进入远端 `dev`，且目标 SHA 的 CI 全绿。本次未达到条件，线上仅执行只读巡检，未启动发布前备份、迁移、部署或发布后的业务验证。

## 线上基线

公网 DNS 与服务器巡检一致，Compose 项目为 `cloudstudy-clyunedev`。四个 UI 入口通过 TLS 校验且响应 HTTP 200。旧后台与移动端域名分别跳转到下表入口。网关 JWKS 接口返回 HTTP 200，包含 1 把 RS256 公钥。

| 入口或组件 | 核查地址 | 运行镜像标签 |
| --- | --- | --- |
| 官网 | `https://phrasestar.clyune.com/` | `58711c87-ps` |
| 学员 Web | `https://learn.clyune.com/` | `92174796` |
| 后台 | `https://admin.phrasestar.clyune.com/` | `9d7e87a3` |
| 移动 H5 | `https://mobile.phrasestar.clyune.com/` | `cb678bd3` |
| Gateway | `https://api.clyune.com/api/v1/auth/jwks` | `bf9ee6b1` |
| IAM | 容器网络 readiness | `b9a7739f` |

服务端代码目录提交为 `4990dd29`。其余运行镜像按标签分组：`7902157c` 用于 assessment、learner，`3e77e636` 用于 content，`9d7e87a3` 用于 workflow、admin-ops，`1de5c1d4` 用于 analytics、audit、commerce、gamification、learning、media、notification、social。

Nginx 为 `active`。15 个后端的 `/actuator/health/readiness` 均返回 `200/UP`。MySQL、Redis、MinIO 的 Docker 健康检查通过，Kafka broker 返回 API 版本。23 个运行容器的重启计数均为 0，MinIO 初始化任务以退出码 0 结束。系统盘当时使用率 23%。

## 发布验收范围

- 发布前固定绿色 CI 对应的 SHA，记录现网 Compose 文件版本与实际镜像标识，备份并核验 MySQL、MinIO 及 Redis、Kafka 的持久化数据。保留备份校验和、恢复验证结果及回滚所需的镜像标识。 [单机编排的迁移与恢复流程](../../infra/docker/clyunedev/README.md#外部-owner-迁移与运行凭据)
- 发布后核对实际镜像、健康探针、官网到学员端的登录入口，以及学员 Web、移动 H5 和管理端的真实登录。使用验收账号验证学员端的定级、计划、今日任务、练习反馈及错题或复习读回。将结果绑定到实际部署镜像和环境。
