# 项目状态

> 更新：2026-12-24。这是仓库唯一记录当前进度的页面，其他文档只链接到这里。进度有变化时直接改本页，不另建交接或恢复文件。

## 现在到哪一步

| 项目 | 状态 | 依据 |
|---|---|---|
| 代码 | 以 `origin/dev` 最新提交为准。`837f6890` 的 CI 全部通过（2026-12-13）。之后整理了文档，按定稿改造了官网，把定级改为做完再讲解，收起了首发之外的入口，这部分只做过本地检查，等推送后看 CI | [CI 记录](https://github.com/tianszpochika-cmd/PhraseStar/actions/workflows/ci.yml?query=branch%3Adev) |
| 设计 | 四端全部定稿，官网代码已按定稿改造（2026-12-24） | [设计定稿基线](06-design/design-baseline-2026-12-24.md) |
| R1 开发卡 | 115/115 于 2026-10-11 签收，只对 `7a6ac0a2` 有效 | [签收账](takeover/LUNA-SIGNOFF.md) |
| 业务测试 | 90 个场景：首轮通过 62，修复后复验通过 13，剩 15 | [剩余场景清单](takeover/qa4c-remaining-scenarios-2026-12-24.md) |
| 人工验收 | 未开始 | [验收准备清单](takeover/DEV-TO-UAT-20261212.md) |
| 生产发布 | 未开始，线上仍是旧版本 | [部署](#部署) |

75 个通过的场景来自不同候选版本，不能当作当前提交的完整验收结果。

## 下一步

**开发**，按顺序做，完成一项就更新本页：

1. **第四步 C：处理剩余 15 个场景。** 见[剩余场景清单](takeover/qa4c-remaining-scenarios-2026-12-24.md)。
2. **第五步：完整复测。** 在同一提交上重跑 90 个场景，部署到独立测试环境，由团队走一遍验收清单。
3. **人工验收，然后小范围试学。**

**内容**，与开发同时进行：备好两周的学习内容和正式定级题，见[首发内容准备](04-content/first-release-content-plan.md)。没有内容不能开始试学。

## 已知限制

- 听力、口语、写作、学习世界（游戏、自习室、形象）和会员未开放，统一由 `packages/i18n/src/first-release.ts` 控制。要开放某一项，从里面的 `CLOSED` 删掉它，再逐页检查。
- 学员还不能提交带正文的客服工单（T74），客服页的说明也偏内部用语，处理 T74 时一起改。
- 跨服务事件默认关闭（`ASSESSMENT_EVENT_RELAY_ENABLED`、`LEARNING_ASSESSMENT_CONSUMER_ENABLED`）。隔离副本只验证过单题链路，197 条历史事件未投递。
- 错题的 1 天和 7 天复测时间只在 assessment-service 计算，未找到提醒学员的实现。
- 官网只用模拟的公开数据检查过，未与真实网关联调，也未在真机上看过。条款正文和备案信息待补。
- 定级报告只能在完成测评的那台设备上打开。服务端没有“最近一次报告”的接口，换设备登录会回到开始页。
- 后台没有定级题的录入功能，题目和讲解都随数据库迁移写入。没有讲解的题只显示正确答案。
- 原生真机、读屏、自然跨日和全量负载未测。

## 上线前再处理

这几件属于开放运营的准备，不影响当前开发。项目负责人已于 2026-12-24 确认留到上线准备时再做，开发期间不用反复提醒。

| 事项 | 怎么做 |
|---|---|
| 把 GitHub 仓库改为私有 | 仓库 Settings 最下方更改可见范围。改完确认 CI 仍能运行 |
| 确认线上服务器在哪里 | 向服务器商确认 SJC 环境的机房位置，结果会影响 ICP 备案 |
| 指定内容负责人和审核人 | 见[首发内容准备](04-content/first-release-content-plan.md) |
| 指定备案负责人 | 按[深圳上线执行清单](08-compliance/shenzhen-launch-execution-checklist.md)询问云服务商。官网条款正文和备案信息也由此补齐 |

## 部署

- 2026-12-11 核对过线上环境。公网入口为 `phrasestar.clyune.com`（官网）、`learn.clyune.com`（学员 Web）、`admin.phrasestar.clyune.com`（后台）、`mobile.phrasestar.clyune.com`（移动 H5）、`api.clyune.com`（网关）。
- 线上各服务的镜像版本不一致，均早于当前 `dev`。15 个后端就绪探针通过，登录后的业务流程未验证。镜像清单见[线上发布门禁记录](07-operations/sjc-release-gate-2026-12-11.md)。
- 编排文件在 `infra/docker/clyunedev/`（目录名沿用旧称），操作步骤见[单机预发布手册](07-operations/clyunedev-single-host-pre-release-runbook.md)。域名以本页为准，发布前重新核对环境。
