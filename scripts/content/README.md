# Phase 1 英语课程候选包

## L01…08、L27、L28 本地候选

从仓库根目录用 Node 20 执行。默认命令只检查，不会连接网络、写库、注册账号或发布。完整导出包含判分材料，只供本地编辑和审核人使用。目标必须是新文件，不要放到前端静态目录。

```powershell
node scripts/content/local-curriculum.mjs
node scripts/dev/run-node-tests.mjs tests/content
node scripts/content/local-curriculum.mjs --export-review .runtime/local-editorial-review.json
```

教材在 [课程目录](../../content/curriculum/tracks/README.md)，[候选定级卷](../../content/assessments/local-placement-candidates.json)单独维护。每卷有 3 道词汇、3 道语法、2 道阅读和 2 段听力脚本。计分建议为每道选择题 10 分，讲解在整卷完成后给出。听力没有经核验的音频，保持未测，不进入分母。起点分数映射仍需教研确认。工具不改动既有 10 题密封题库。

编译器 `buildCurriculum()` 返回分级课程、定级卷和来源信息。`buildOwnerDrafts(pack)` 先复检，输出两组后台输入。只在获授权的本地测试环境由有权限的编辑操作，沿用 API Gateway、IAM、幂等键和内容服务的版权控制。

| 输出 | 接口 | 约束 |
|---|---|---|
| `batches[]` | `POST /api/v1/admin/content-commands/import/batch` | 每批最多 100 行，默认预检。词条、知识点和练习分别保留来源及待审核状态。按行检查结果，不能仅看 HTTP 状态。 |
| `readings[]` | `POST /api/v1/admin/content-commands` | 单条 `CREATE_DRAFT`，不支持批量预检。保存后使用服务端版本，重试同一请求复用原键。初次导入以外的编辑应读回版本后走版本锁流程。 |

阅读题的 `evidenceBlockId`、中文解释和变式关联始终保留在 `curriculum.lessons[].article.reading` 中。为使最初的 90 篇草稿可以按原幂等键重放，默认导出的 B9 写入样本保持原样。在导出命令末尾加 `--with-reading-evidence` 可为新版 B9 的 `gradableQuestions` 补上依据段落标识，保留原题号并重算输入摘要。该样本用于新稿审核，已有课程必须读回最新状态版本再使用 `SAVE_DRAFT`，不能按旧键重发不同内容。中文解释和变式关系不进入封闭的阅读输入。

草稿没有批准权、发行授权或媒体凭证。自动检查只证明结构、引用、时长预算和受检字段满足规则。答案语义、词义、难度、权利和正式使用要另行复核，不能把排课预览当成实际学习记录。

L39 可将离线模拟服务的一份 UTF-8 JSON 通过标准输入交给 `node scripts/content/check-ai-draft.mjs`。仅接受 fixture-v1、提示词 1.0.0 的 MOCK 草稿，最多 512 KiB。成功只输出 VALID_DRAFT、计数和禁止学习标记。失败返回 INVALID_DRAFT 与非零退出码，不回显原文。

已通过本地编辑 API 建好完整候选时，可在 Windows 本地 Docker Desktop 运行 `node scripts/content/check-local-drafts.mjs`。它只读核对本次候选的词条、条目、阅读题与正文，若核对时已有公开投影、稿件缺失或版本内容变化则退出非零。它不输出答案或账号信息，不适用于已正式发布或已由编辑改稿的资料。

## L01…03、L09…14 未发布候选试学

在项目根目录使用 Node 20 和 JDK 25。该控制台供编辑逐课试做，直接读取本地候选，不能保存正式成绩。它不会调用网关、访问业务数据库或向模型发送内容。每次进入必须指定 `trial-` 加 3 至 6 位数字的模拟代号，不能输入真实邮箱、姓名或账号。两次使用同一代号可恢复进度。代号只分隔本机档案，不提供身份认证。

```powershell
# 手动作答，使用北京时间。第一次可自行选择起点及预算
node scripts/content/course-trial.mjs --alias trial-301 --level A1 --minutes 15
# 手动模式，使用指定日期进行模拟。完成当日任务后可输入 /next
node scripts/content/course-trial.mjs --alias trial-302 --level A2 --minutes 30 --date 2026-12-01
# 两档自动演练。相同起点、代号与参数重跑会恢复未完成的题，不会重复记账
node scripts/content/course-trial.mjs --alias trial-62101 --level A1 --minutes 15 --date 2026-12-01 --rehearse 14
node scripts/content/course-trial.mjs --alias trial-62102 --level A1 --minutes 45 --date 2026-12-01 --rehearse 14
```

默认方向 `DAILY_ENGLISH` 按候选章节递进，起点支持 A1、A2、B1，分别有 90、60、30 个可选单元。`--goal ZERO_BASIS` 仅使用 30 个 A1 单元。预算可为 5、15、30 或 45 分钟。未完成或时间不足的任务保留在当日记录中，不能倒退日期或循环复用旧课填满缺口。任务时长是教学估计，实际用时另计。改起点、预算、教材版本时使用新代号。

| 操作 | 输入 |
|---|---|
| 选择、填空、重组 | 输入 a、b 或 c，按提示直接填词，或按句子顺序输入以空格分隔的编号。提交后查看解释和阅读依据。 |
| 阅读 | `/plan` 看当天预算和顺延，`/read` 看题目所在短文，`/block 2` 看第二段双语原文，`/lesson` 看词汇搭配和语法提示。 |
| 词汇 | `/word office`、`/save office`、`/saved`、`/remove office`。三个级别的首周共 105 词有独立的词形与辨析候选，其他词如实说明。 |
| 本地朗读 | 只在输入 `/speak office` 时调用 Windows 已安装的英文 SAPI 合成音。没有英文语音则回到文字练习，不存录音、不影响系统音量。它不能替代授权音频。 |
| 复习与恢复 | `/errors grammar` 按类型查错题，`/repair` 加练一道变式，`/back` 回到日计划，`/alerts off` 或 `/alerts on` 切换延迟提醒。`/retry` 只读最近回执，`/quit` 退出。 |

进度按手动作答和自动演练分别保存在 `.runtime/course-trial/`，只记录模拟代号、引用、判断、收藏和偏好，不写原始答题文本。每次更新都先刷盘再原子替换，遇到 Windows 短暂占用会有限重试。若失败，请关闭占用该文件的窗口后重跑相同命令，保留原进度文件。

`TrialRules.java` 直接使用学习服务的 DailyAllocation 和 Sm2Scheduler，以及测评服务的 AssessmentMistake。当天纠正后满一天开始 D+1，成功后再过七天开始 D+7，未通过则重新安排。演练用固定的合成对错覆盖三类错题、复测失败、变式与重新打开，走同一判题和存档逻辑。结果表示离线候选流程能运行，不能替代真实用户连续学习、正式教材审核、跨设备或线上验收。

## L23、L24、L44 本机互动练习

使用 Node 20 和 JDK 25，在项目根目录执行 `node scripts/content/play-local-games.mjs`。这是使用候选课文的独立控制台练习，仅编译测试源和它依赖的领域类，不用数据库或网络，不改变客户端首发入口。

1. 选择 1、2、3、4 进入拼句、释义配对、限时选词或字母拼图。拼句输入车厢编号顺序，配对输入按英文顺序排好的三个释义编号，选词每题 20 秒，字母拼图输入单词。
2. `/p` 暂停与继续，`/r` 重开，`/b` 返回，`/q` 退出。三题至少答对两题算通过，本地每个角色每个玩法每天只结算一次。超时按输入回车时检查。
3. 5 查看衣柜和换装，6 查看匿名周榜，7 切换模拟角色，8 用作答回执的编号复习短文、词条和例句。周榜按北京时间周一重新统计，默认不参加。
4. 演练进度和衣柜写入仓库忽略目录 `.runtime/practice-games/`，同一目录只运行一个交互进程。这些记录没有正式账号、权益、积分或排名效力。没有向 Kafka 投递事件。

测试用 `mvn -B -ntp -f services/gamification-service/pom.xml -Dtest=LocalStudyGamesTest test`。正式开关、授权题单和生成正式奖励所需的可信完成事件仍按服务端策略处理。

## L13 高级候选包

从仓库根目录运行。该组独立于原有 90 个 A1…B1 单元，使用同一份私有选项重排、词条和 B9 草稿格式。C2 仅是供教研校准的候选标签。原预览和默认学习路径都不会自动加载本组。

```powershell
node scripts/content/advanced-curriculum.mjs
node scripts/content/advanced-curriculum.mjs --export-review .runtime/advanced-private-review.json
node --test tests/content/advanced-curriculum.test.mjs tests/content/local-curriculum.test.mjs
& .runtime/phase2-venv/Scripts/python.exe scripts/content/check-advanced-contracts.py
node scripts/content/check-advanced-drafts.mjs --dry-run
```

导出文件包含私有答案和未签收材料，必须指定新路径。Python 校验使用[隔离实验环境](../../services/ai-orchestrator/README.md)中的 jsonschema，不启动模型。末条命令要求本机受控环境及既有合成教研账号，只检查词条、知识点和练习，禁止正式导入。阅读命令无真实预检接口，单独按 B9 格式校验。

- [B2](../../content/curriculum/tracks/advanced-b2.json)、[C1](../../content/curriculum/tracks/advanced-c1.json)、[C2](../../content/curriculum/tracks/advanced-c2.json) 每课含三段双语阅读、五词和十条例句、三个语法语境、两组各三道阅读题、三轮对话以及书面任务与参考答复。词汇题由 `lexical` 逐题编写，`usage` 保存词条的双语例句，`inference` 的三题与三个段落依次对应。选项行的第一个选项是编写答案，导出时重排并建立同组变式。
- [候选定级](../../content/assessments/advanced-placement-candidates.json) 每档十题，包含两段没有录音的听力脚本。听力保持未测，其他题待校准。不得替换密封题库。
- [四六级原创练习](../../content/assessments/advanced-cet-practice.json) 仅供专项自练，每组含三题、翻译、写作和核对要点。非正式试卷，不估算正式等级或计分。

## L13 双语例句与新课候选

下列命令从根目录执行，默认只检查本地文件。[首批](../../content/curriculum/tracks/lexical-pilot.json)包含本地 Qwen 辅助生成、逐词订正的 24 词和 48 条双语例句。[第二批](../../content/curriculum/tracks/lexical-frequent-02.json)是另外编写的 45 词及 90 条例句，未调用 Qwen。两批独立于原来 90 天的本机教材。

~~~powershell
node scripts/content/lexical-coverage.mjs
node scripts/content/lexical-pilot.mjs
node scripts/content/lexical-pilot.mjs --queue frequent-02
node --test tests/content/lexical-pilot.test.mjs tests/content/lexical-intake.test.mjs
& .runtime/phase2-venv/Scripts/python.exe scripts/content/check-advanced-contracts.py --queue frequent-02
~~~

覆盖统计按词头、独立例句、语法题目、阅读原文和题目分别去重核对，按级别与来源列出目标差额。语法知识点按标题计数，近义内容仍需教研复核。只计专门给词条编写的双语例句，不重复计算被多个词头引用的同一个课文段落。听力稿在有合规音频前保持未测。主练习变式须有不同题干、同一技能和双向关联。以上数字均为待审材料，不能据此确定正式可用量。

编写批次要准备同名的[选词与场景队列](../../ai/experiments/local-qwen-v1/queues/frequent-02.json)、词条、[课程](../../content/curriculum/tracks/lexical-frequent-02-lessons.json)和[分级卷](../../content/assessments/lexical-frequent-02-placement.json)。队列每组三词。每词包括搭配及译文、两条独立场景的双语例句、一道专门编写的词义题。例句仅遮去一次原形词，保留中译和同组的三个选项。评测口径为双语闭集，去掉中译后某些题会有多个合理解。每篇阅读分三段，两组各三题依次对应三个证据段。

从本机受限目录导出独立盲解单。默认模式生成双语遮空题。加上 `--course` 后导出词义、语法、阅读原文及题目和可解的分级题。两种模式都隐藏答案、解析和评分规则。使用新的文件名，脚本拒绝覆盖。独立答题者在另一份本机 JSON 中填写相同的 `revision` 和按选项次序排列的 `answers` 字符串，每题写 a、b 或 c，允许空白分隔。题面或阅读原文有改动后必须重新导出并核对。盲解一致不能代替语言、难度、授权和发布审核。

~~~powershell
node scripts/content/lexical-review.mjs --queue frequent-02 --export .runtime/phase2-lexicon/words.json
node scripts/content/lexical-review.mjs --queue frequent-02 --check .runtime/phase2-lexicon/words-answers.json
node scripts/content/lexical-review.mjs --queue frequent-02 --course --export .runtime/phase2-lexicon/course.json
node scripts/content/lexical-review.mjs --queue frequent-02 --course --check .runtime/phase2-lexicon/course-answers.json
node scripts/content/lexical-pilot.mjs --queue frequent-02 --export-review .runtime/phase2-lexicon/all-private.json
node scripts/content/lexical-pilot.mjs --queue frequent-02 --export-preview .runtime/phase2-lexicon/preview-private.json
~~~

后台编辑预览只支持 A1、A2、B1。高级材料保存在完整复核包。`--export-review` 和 `--export-preview` 包含参考答案和待审命令，只供受限编辑审查，不得分发给学员。下列两个操作才需要受管本机栈和合成编辑账号。第一个仅核对词汇、语法及其练习的批量导入格式，第二个用本机浏览器核验章节、例句、变式、分级反馈与阅读证据。它们不创建草稿，不提交发布，也不变更原有的学习版本。

~~~powershell
node scripts/content/check-advanced-drafts.mjs --dry-run --queue frequent-02
node scripts/content/lexical-preview-browser.mjs --queue frequent-02
~~~

### 高阶选词及词典增量

[高阶批](../../content/curriculum/tracks/lexical-upper-03-lessons.json)补充 C1、C2 阅读各三篇，每篇另有六道同一语法点的不同练习。使用上节命令将批名改成 upper-03。该批不含 A1、A2 或 B1，不能在旧后台预览，使用完整导出及课程盲解校验。未录制的听力脚本不计入解题分母。

原 90 个单元的 450 个词条有四份独立的补充文件，[A1](../../content/curriculum/tracks/usage-a1.json)、[A2 前半](../../content/curriculum/tracks/usage-a2-part1.json)、[A2 后半](../../content/curriculum/tracks/usage-a2-part2.json)和 [B1](../../content/curriculum/tracks/usage-b1.json)。按原单元内的词头和词性匹配，补入中英释义、另一组搭配和两条不同语境的双语例句。生成的是内存中的新草稿，没有覆盖原版。单独统计使用 --supplement，全部材料合计使用 --dictionary。词典包只计入词汇和例句，盲解单不计入学员练习数量。

新增词典按 [essentials-04](../../content/curriculum/tracks/dictionary-essentials-04.json) 格式分包。文件名为 dictionary-批名.json。每包同一级别、版本为 1、状态固定 DRAFT_ONLY。terms 中每个英文词头对应词性、英文释义、中文释义、英文搭配、中文搭配以及两组双语例句。不同包不得复用词头。新词与补充包都要求搭配和每条英文例句恰好出现一次目标词，屏蔽后保留中文线索。英文换词后完全相同的句式会报错。近似检测按去掉常用功能词后相同的连续词组寻找可疑句对，还需要逐条检查上下文、自然程度和同义干扰项。

~~~powershell
node scripts/content/usage-supplement.mjs --available 'term word example'
node scripts/content/usage-supplement.mjs --progress
node scripts/content/usage-supplement.mjs --dictionary
node scripts/content/usage-neighbors.mjs
node scripts/content/lexical-coverage.mjs --dictionary
node --test tests/content/usage-supplement.test.mjs
& .runtime/phase2-venv/Scripts/python.exe scripts/content/check-advanced-contracts.py --supplement
& .runtime/phase2-venv/Scripts/python.exe scripts/content/check-advanced-contracts.py --dictionary
~~~

双语闭集盲解以词为单位，起点从 1 算起。75 词及以下一份，更多词按 50 一份切分，不足 50 的尾卷使用实际剩余量。每词有两道题，答卷独立填写 revision 和 answers。本机核对器只读受限目录内以 ai-、placement-、learning- 或 root- 开头的 JSON 答卷。每次重算题面及选项摘要，新旧版本分开计数。旧版、漏答或答错均不会计入当前完整通过量。没有本机私有证据时，不能复现既有答卷成绩，应重新导出独立作答。严格检查要求每道题都在当前版本下有答卷且完全一致。题型判定、结构筛查及独立盲答不授予编辑或发布权限。

~~~powershell
node scripts/content/usage-supplement.mjs --export essentials-04 1 50 .runtime/phase2-lexicon/review-1.json
node scripts/content/usage-supplement.mjs --check essentials-04 1 50 .runtime/phase2-lexicon/placement-review-1.json
node scripts/content/check-usage-reviews.mjs
node scripts/content/check-usage-reviews.mjs --strict
node scripts/content/check-usage-reviews.mjs --queue essentials-04
~~~

按批次查看时，reviewedDictionary 只返回新增词头，要求各卷的版本对应当前候选，并排除由同一编写角色署名的答卷。角色根据本机分工和答卷文件前缀判断，不作为人员身份认证或版权证明。包代码为 VOCAB-EN-LAB 加批名，独立来源为 LOCAL-EN-DICTIONARY-V1，状态 DRAFT_ONLY。源文件规范化后的摘要覆盖词性、双语释义、搭配与原句，输入摘要另行绑定批量命令，复核摘要同时绑定两者与答题卷版本。只改搭配也会改变完整摘要。原始 450 词的增补不提供这种独立草稿包。受控草稿流程须固定完整摘要且保持待审，不改变旧版本。

只有以下命令使用合成编辑账号和本机网关。每批至多 100 项，模式固定为 dryRun=true，要求 accepted 和 invalid 都为零。词典命令限定单个明确批名。完整截面核对使用 --catalogue，按顺序检查高级包、三个选词课程包、原词条补充包和新增词典包。仅检查批量接口支持的词条、语法点和练习输入，分级和阅读原文单独验证。完整核对成功时在 .runtime/phase2-lexicon 中保存含输入摘要和统计的 preflight 文件，不含账号或原文。

~~~powershell
node scripts/content/check-advanced-drafts.mjs --dry-run --supplement
node scripts/content/check-advanced-drafts.mjs --dry-run --dictionary essentials-04
node scripts/content/check-advanced-drafts.mjs --dry-run --reviewed essentials-04,a1-02
node scripts/content/check-advanced-drafts.mjs --dry-run --catalogue
~~~

只验已完成双语交叉核对的新增词典时，--reviewed 接受用英文逗号隔开的批名。缺卷、答卷不匹配或指定旧课增补时会在连接本机前退出。证据包含每包的源、输入、交叉核对摘要和预检结果。

## 2026-09 独立自检包

`phase1-english-units.json` 包含 4 个原创成人学习单元（A1 两个、A2 一个、B1 一个），共 24 个条目。每个单元按目标、示例、表达提示、练习、自检与次日复习组织。练习属于自检，不含自动判分、假音频、外部素材或真实个人资料。

运行只读检查：

```powershell
node scripts/content/prepare-phase1-english-units.mjs --check-public
node --test tests/content/phase1-english-units.test.mjs
```

如需给独立编辑和审核人查看 B9 `CREATE_DRAFT` 输入，可将确定性的命令计划写入指定文件：

```powershell
node scripts/content/prepare-phase1-english-units.mjs --write-plan .\phase1-english-draft-plan.json
```

旧自检包只生成命令计划。2026 年 9 月检查时使用的占位权利凭证不能作为使用权证明。当前 B9 内容版本草稿的权利状态为 PENDING，正式流程按 [ADR-0032](../../docs/10-decisions/0032-first-release-scope.md) 执行。旧脚本仍拒绝 `--apply`、`--apply-drafts` 和 `--publish`。

2026-09-23 本地 Gateway `GET /api/v1/public/content/catalog` 返回 0 项，旧候选包的 4 项当时均未发布。这个记录只覆盖当时的本地环境。
