# 项目状态

> 更新：2026-12-24。这是仓库唯一记录当前进度的页面，其他文档只链接到这里。进度有变化时直接改本页，不另建交接或恢复文件。

## 现在到哪一步

| 项目 | 状态 | 依据 |
|---|---|---|
| 代码 | 以 `origin/dev` 最新提交为准。最后一次功能改动是 `837f6890`，CI 全部通过（2026-12-13），之后只整理了文档和一个测试的输出目录 | [CI 记录](https://github.com/tianszpochika-cmd/PhraseStar/actions/workflows/ci.yml?query=branch%3Adev) |
| 设计 | 四端全部定稿（2026-12-24）。官网代码尚未按定稿修改 | [设计定稿基线](06-design/design-baseline-2026-12-24.md) |
| R1 开发卡 | 115/115 于 2026-10-11 签收，只对 `7a6ac0a2` 有效 | [签收账](takeover/LUNA-SIGNOFF.md) |
| 业务测试 | 90 个场景：首轮通过 62，修复后复验通过 13，剩 15 | [剩余场景清单](takeover/qa4c-remaining-scenarios-2026-12-24.md) |
| 人工验收 | 未开始 | [验收准备清单](takeover/DEV-TO-UAT-20261212.md) |
| 生产发布 | 未开始，线上仍是旧版本 | [部署](#部署) |

75 个通过的场景来自不同候选版本，不能当作当前提交的完整验收结果。

## 下一步

**开发**，按顺序做，完成一项就更新本页：

1. **官网代码按定稿修改。** 页面、路由和文件的对应关系见[设计定稿基线](06-design/design-baseline-2026-12-24.md#对应代码)。完成标准：桌面和手机逐页与 Figma 对照，官网测试和类型检查通过。
2. **定级改为做完再解释。** 途中只显示已保存和进度，完成后在结果页逐题讲解，学员 Web 和移动端一致（R1-021，[ADR-0032](10-decisions/0032-first-release-scope.md)）。
   - 途中的对错文案在 `apps/learner-web/src/pages/AssessmentPage.vue`、`apps/mobile/src/pages/assessment/assessment.vue` 和 `packages/i18n/src/mobile-experience.ts`。
   - 作答接口目前逐题返回 `outcome` 和 `explanation`（assessment-service 的 `P1PlacementJdbcController`）。改为完成后随报告返回，先改契约，再改服务和两端页面。
3. **核对首发入口。** 听力、口语、写作、游戏、考试训练、会员和支付的入口关闭或如实说明，范围见 [mvp-scope](../requirements/mvp-scope.md)。
4. **第四步 C：处理剩余 15 个场景。** 见[剩余场景清单](takeover/qa4c-remaining-scenarios-2026-12-24.md)。
5. **第五步：完整复测。** 在同一提交上重跑 90 个场景，部署到独立测试环境，由团队走一遍验收清单。
6. **人工验收，然后小范围试学。**

**内容**，与开发同时进行：备好两周的学习内容和正式定级题，见[首发内容准备](04-content/first-release-content-plan.md)。没有内容不能开始试学。

## 已知限制

- 听力、口语、写作、支付未开放。
- 跨服务事件默认关闭（`ASSESSMENT_EVENT_RELAY_ENABLED`、`LEARNING_ASSESSMENT_CONSUMER_ENABLED`）。隔离副本只验证过单题链路，197 条历史事件未投递。
- 错题的 1 天和 7 天复测时间只在 assessment-service 计算，未找到提醒学员的实现。
- 原生真机、读屏、自然跨日和全量负载未测。

## 等项目负责人处理

首发范围、定级反馈和仓库可见性已于 2026-12-24 决定，见 [ADR-0032](10-decisions/0032-first-release-scope.md)。下面几件需要项目负责人本人处理，完成后从本表删除。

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
