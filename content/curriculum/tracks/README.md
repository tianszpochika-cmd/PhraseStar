# 场景轨道

首期优先 workplace、interview 和 presentation；travel 与 social 作为后续扩展。

## 本地英语候选

`everyday`、`everyday-more`、`everyday-extension` 为三个编写批次。每批按 A1、A2、B1 分文件，每级合计 30 篇。稿件由 Codex 依据课程框架和首发内容计划辅助编写，元数据见[编译器](../../../scripts/content/local-curriculum.mjs)的 provenance。仅供编辑审核。未使用真实学习者资料，没有录音、正式教学审批或发行授权。

每课的 `id` 和 `articleId` 固定。正文有三段，段落顺序与三道阅读题的依据段落一一对应。修改已入库课程须新建版本，不能重新分配旧编号或改写历史。每个词条的最后一个数字是例句所在段落，按 1 起算。以下是私有编写格式。

| 字段 | 每行顺序 |
|---|---|
| blocks | 英文原文、中文译文 |
| words | 词条、词性、中文义项、搭配、搭配译文、段落编号 |
| grammar.examples | 带空格标记的句子、正确填词、两个干扰选项 |
| questions | 阅读问题、正确答案、两个干扰选项、中文解释 |

编译时重排选择题选项并保留版本与变式关系。每道词汇题有识义、反向提取、搭配填空三种问法。每个语法点有三个语境。阅读变式练习的是同一篇中的其他信息定位。原始数据和答案不得作为公开课程响应。

在 Node 模块中用 `previewCoverage(buildCurriculum(), {days: 30, minutes: 15, startLevel: 'A2'})` 查看单级预排。函数分别来自 [检查器](../../../scripts/content/local-curriculum-check.mjs)和编译器。基础方向 ZERO_BASIS 仅含 30 个 A1 单元。日常方向 DAILY_ENGLISH 按 A1、A2、B1 递进，是编辑分类，不直接作为学员服务的目标代码。四六级方向在缺少专项题库时保持不可选。没有课程的日期如实列出，不循环补数。

5、15、30、45 分钟各有一份时间预算。可由调用者提供只读到期项 `due: [{id: 'review-1', day: 2, minutes: 1}]` 检查顺延。没有到期项时让出时间给精读。预览不预测到期时间、不改变掌握度、不按日期自动升级。实际课程、审核版本、计时、等级与复习仍由对应服务决定。
