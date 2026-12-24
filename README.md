# 语学星 PhraseStar

面向中国大陆 18 岁以上成人的英语学习平台。用户选目标、做定级，每天按计划学习词汇、语法和阅读，错题和到期内容会回来再练。

运营主体：深圳云澜深境科技有限公司

**当前进度和下一步看 [docs/STATUS.md](docs/STATUS.md)。**

## 从哪里开始

| 你要做什么 | 看这里 |
|---|---|
| 了解进度、领取任务 | [项目状态](docs/STATUS.md) |
| 开发代码 | [AGENTS](AGENTS.md) |
| 做界面 | [设计定稿基线](docs/06-design/design-baseline-2026-12-24.md) |
| 了解首发做什么 | [mvp-scope](requirements/mvp-scope.md) |
| 启动、测试、排障 | [本地开发指南](docs/07-operations/local-development.md) |
| 查其他文档、写文档 | [文档中心](docs/README.md) |

## 目录

| 目录 | 内容 |
|---|---|
| `apps/` | 四个前端：`official-site` 官网、`learner-web` 学员 Web、`mobile` 移动端、`admin-web` 后台 |
| `services/` | Java 微服务，含网关和 IAM。`core-api` 是旧版兼容服务 |
| `packages/` | 接口契约、生成的客户端、设计 Token、文案等共享代码 |
| `database/` | 基础迁移、测试数据与 Redis 说明。各服务的迁移在自己的目录 |
| `requirements/` | 需求、范围、验收标准和历史任务台账 |
| `docs/` | 设计、架构、运维、决策和验收记录 |
| `evidence/`、`artifacts/` | 带校验值的历史证据，不要改动 |

## 本地启动

需要 Node 20.19.5、pnpm 10.19.0、Java 25、Maven 3.9.9 以上和 Docker。版本以 `config/toolchain-baseline.json` 为准。

首次启动要准备数据库和权限，请按[本地开发指南](docs/07-operations/local-development.md#首次启动)操作。之后日常启动：

```sh
pnpm ports:check
pnpm infra:up
pnpm services:run -- --all --timeout-ms 120000
```

再按需启动前端：

| 前端 | 命令 | 地址 |
|---|---|---|
| 学员 Web | `pnpm --filter @englishflow/learner-web dev` | `http://127.0.0.1:18180` |
| 后台 | `pnpm --filter @englishflow/admin-web dev` | `http://127.0.0.1:18181` |
| 官网 | `pnpm --filter @englishflow/official-site dev` | `http://127.0.0.1:18182` |
| 移动 H5 | `pnpm --filter @englishflow/mobile dev:h5` | `http://127.0.0.1:18183` |

端口固定。被占用时先停掉占用的程序，不要换端口。

## 提交前

```sh
pnpm test
pnpm typecheck
pnpm test:p1r
node scripts/check-dod.mjs
node scripts/dev/run-node-tests.mjs apps/learner-web/tests   # 其他应用同理
```

`pnpm test` 只跑 `packages/i18n`，应用测试要用最后一条另跑。`check-dod.mjs` 目前会退出 1：它把 `run-rv2-node.mjs:528` 的函数调用误判为密钥，本机有 `.runtime/` 时也会报里面的测试证书。
