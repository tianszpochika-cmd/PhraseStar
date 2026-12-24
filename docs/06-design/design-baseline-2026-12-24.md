# 设计定稿基线（2026-12-24）

移动端、学习 Web、管理后台和官网都以下列 Figma 文件为定稿，由项目负责人于 2026-12-24 确认。

## 以哪份为准

| 端 | 定稿 | 画面数 | 状态 |
|---|---|---:|---|
| 移动端（H5 / App） | [R5 · 移动学习 · 首次体验](https://www.figma.com/design/UpcXTamTjwrb5OQg9WJiFu/?node-id=486-12319) | 242 | 定稿 |
| 学习 Web | [R5 · 学习 Web · 首次体验](https://www.figma.com/design/cbUQgN4Kdd3GrYeDVfF7sk/?node-id=590-26) | 227 | 定稿 |
| 管理后台 | [R5 · 平台管理 · 首次体验](https://www.figma.com/design/6MFznMfdS9RvkmZ1GCateA/?node-id=1135-108) | 242 | 定稿 |
| 官网 | [定稿 · 桌面](https://www.figma.com/design/UdONc7ziqIJAiUDSQRyDG2/?node-id=417-3575)、[定稿 · 手机](https://www.figma.com/design/UdONc7ziqIJAiUDSQRyDG2/?node-id=417-3576)、[说明与元件](https://www.figma.com/design/UdONc7ziqIJAiUDSQRyDG2/?node-id=417-3598) | 28 + 29 | 定稿 |

官网代码目前仍是 R5 的实现，尚未按定稿修改。

## 使用规则

1. 先看该端的 R5 区块。R5 没有覆盖的页面，用同一文件里的基础稿：移动端 A 至 Y 各页，学习 Web V1.1，管理后台 V1.1。
2. 同一页面在两处都有时，以 R5 为准。R2、R3、R4 和「体验优化 12.12」区块只供追溯。官网只看「官网定稿」页，其余两页标为历史。
3. 设计稿中的姓名、分数、题目和数量是示例，不是产品数据。
4. 定稿后不再开新的整体改版。要改某一页，先说明问题和涉及页面，改完在本页记一行。
5. 定级页不逐题显示对错，只显示保存和进度，完成后统一讲解，见 [ADR-0032](../10-decisions/0032-first-release-scope.md)。设计稿若有不同画法，以此为准。
6. 设计定稿不等于开发完成。R5 的实现仍需按[验收准备清单](../takeover/DEV-TO-UAT-20261212.md)验收，逐页对照见 [R5 对照表](../takeover/r5-20261212/README.md)。

## 官网定稿要点

- 首页为完整页面：四步学习、错题与复习、课程、设备、常见问题。首屏用扁平的圆与环，不用 3D 星球图。
- 导航为课程、怎么学、学习设备、帮助。会员未开放购买，放在页脚。
- 字级：桌面 56 / 40 / 32 / 20 / 16 / 14，手机 36 / 28 / 24 / 18 / 16 / 14。文字样式在 Figma 的「官网」分组。
- 听力、口语、写作只作示例，不写成已开放。
- 错题只写「收进错题本、换一句再练」，词汇写「到期回到今日任务」。assessment-service 会计算错题的 1 天和 7 天复测时间，但新服务中没有找到用它提醒学员的代码，接通前官网不作承诺。
- 未单独画平板、深色模式和英文版。

### 对应代码

| 设计 | 路由 | 文件（`apps/official-site/`） |
|---|---|---|
| 导航、页脚 | 全站 | `components/` 的站点头尾 |
| 01、01a 至 01e | `/` | `pages/index.vue`、`components/v1/home/` |
| 02 | `/courses` | `pages/courses/index.vue` |
| 03、03a、03b、04、04a、04b | `/courses/:id` | `pages/courses/[id].vue` |
| 05 | `/method` | `pages/method.vue` |
| 06 | `/download` | `pages/download.vue` |
| 07、07a 至 07c | `/start` | `pages/start.vue` |
| 08 | `/pricing` | `pages/pricing.vue` |
| 09 | `/help` | `pages/help.vue` |
| 10、10a 至 10c | `/privacy`、`/terms`、`/minors`、`/compliance` | 同名页面 |
| 11 | 错误页 | `error.vue` |
| 13、14 | `/about`、`/announcements` | 同名页面 |

`/world` 和 `/status` 已不在定稿的导航和页脚中，开发时再决定保留还是下线。

### 上线前补齐

条款正式正文、备案信息，以及定级说法与学习端的核对。

## 已移除的旧设计资料

2026-12-24 从工作树删除，需要时到提交 [`837f6890`](https://github.com/tianszpochika-cmd/PhraseStar/tree/837f6890/) 查看，不据此开发。

- 移动端 UI 规格第 1、2 轮，三端前端改造计划，逐页 UI 审查。
- 移动端 Figma 改造监督账，Web 学员端 Figma 业务覆盖。
- 官网 V1 追溯与审阅、官网提案 06、移动端提案 04，以及 2026-09-22 的学员端和移动端改造记录。

仓库仍保留[静态原型](v2-980plus/redesign/mockups)和[后台改造记录](v2-980plus/admin-experience-2026-09-22/README.md)，因为检查脚本会读取它们。它们不是设计依据。

## 变更记录

| 日期 | 端 | 内容 |
|---|---|---|
| 2026-12-24 | 三端 | R5 定稿 |
| 2026-12-24 | 官网 | 由 R6 候选精修后定稿，补齐课程详情、条款、关于、公告和交互状态 |
