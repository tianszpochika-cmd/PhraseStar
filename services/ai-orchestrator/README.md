# ai-orchestrator

## 第 16 批本机 Qwen 实验

使用已有 Python 3.11 虚拟环境，首次安装见下方第七批说明。实验服务只接受合成练习，显式选择本地模型或模拟提供方。真实模型进程由实验服务独占，首发默认启动清单和网关没有新增入口。模型输出仅供练习和待审内容使用。

从仓库根目录运行下列 PowerShell。将 `$base` 指向本机已有的模型目录。固定端口检查失败时先核实占用者，避免第二次加载模型。

```powershell
$base = Join-Path $HOME 'Documents/Codex/2026-12-11/qwen4-35b-a3b-uncensored/work/local-qwen4'
$env:LOCAL_QWEN_SERVER = Join-Path $base 'runtime/llama-server.exe'
$env:LOCAL_REVIEW_GGUF = Join-Path $base 'models/Qwen4-35B-A3B-Q4_K_M.gguf'
$py = (Resolve-Path .runtime/phase2-venv/Scripts/python.exe).Path
pnpm ports:check -- --service ai-orchestrator
if ($LASTEXITCODE) { throw 'ai-orchestrator occupied' }
pnpm ports:check -- --service qwen-local
if ($LASTEXITCODE) { throw 'qwen-local occupied' }
Push-Location services/ai-orchestrator
try {
    & $py -m local_lab.qwen_check
    if ($LASTEXITCODE) { throw 'Qwen benchmark failed' }
} finally { Pop-Location }
```

以同样的环境和端口检查运行其他模式，每次只选一个命令。

| 命令（在本目录运行） | 行为 |
|---|---|
| `& $py -m local_lab.qwen_check` | 在真实端口验证自由输入、教师上下文、语法、作文、长句、建议、情景、教研、注入拦截和流式断开后恢复。另查两身份隔离、重试幂等、删除和撤权。结束时释放本次启动的服务。 |
| `& $py -m local_lab --enable-qwen --ui-sessions` | 为同机开发代理启动模型和编排服务。按 Ctrl+C 退出，撤销进程内能力并清理临时文件。若手动调试服务端，可去掉 `--ui-sessions`，改用下方独立环境变量。 |
| `& $py -m local_lab.drafts` | 只用模型端口。按第 13 批合成队列进行本地生成、筛查和断点重跑。 |

模型使用 `127.0.0.1:18101`，编排服务使用 `127.0.0.1:18100`。只读取已有 GGUF，关闭模型网页、代理和重定向。单推理槽，CPU 专家层、5 个生成线程、6 个批处理线程、4096 上下文和每次最多 768 个输出 token。编排调用含排队最多 90 秒，网络或结构错误最多重试一次。若已有同一个受控模型进程且明确知道它的凭据，可向当前进程注入 `PHRASESTAR_QWEN_KEY` 复用，要求该进程已注册到固定端口、未认证返回 401、唯一模型别名为 `qwen4-35b-a3b-local`。服务不会关闭借用的进程。

### Windows 持久会话与恢复

受管启动会先检查本项目私有会话的所有权、心跳和持久化标记。首次启动在连接实验库和绑定合成身份前检查模型，创建子进程时再检查一次。独立评测、词汇生产和 Windows 上的离线语法脚本共用后一次检查。离线语法脚本使用项目的 Python 3.11 虚拟环境。

冷启动返回和已运行实例复用前，管理器在私有目录发起一次随机挑战。持有者确认自有模型进程仍在运行，复查固定端口模型接口的未认证拒绝、认证和唯一模型别名，全程不触发推理。只有成功复用后才返回 `started=false`。挑战失败时拒绝复用，不会再启动一个实例。普通 `status` 只检查管理心跳，`python -m local_lab --probe-ui` 才要求实时核验。调用方不会收到模型密钥。

Windows 检查只读本机常规名称为 llama-server.exe 和 llama-cli.exe 的进程，提取 -m 或 --model 指定的本地 GGUF。文件身份相同或内容完全相同时拒绝加载。等长但内容不同的权重可以通过。缺少权限、路径不明确或检查超时时，当前启动会停止。不会请求其他端口、接管进程或记录命令行。项目内部用互斥锁串行检查和启动，无法约束其他程序在检查之后发起的新加载，也不识别改名的运行器。请保留启动前的端口检查。

先完成上述 Python 安装并按上方命令设置两个模型路径。启动首发本机环境时为学员 Web 和后台的开发进程单独设置 `VITE_LOCAL_AI=1`。从仓库根目录运行以下命令。要求本机网关、IAM 和受管 Docker MySQL 已就绪，既有合成账号 `learner`、`learner45`、`editor` 均已完成成人确认和协议签署。

```powershell
node services/ai-orchestrator/windows-local.mjs configure
node services/ai-orchestrator/windows-local.mjs start
node services/ai-orchestrator/windows-local.mjs status
node services/ai-orchestrator/windows-local.mjs backup
node services/ai-orchestrator/windows-local.mjs verify-restore <backup-uuid>
node services/ai-orchestrator/windows-local.mjs stop
```

首次配置核验模型与运行器所在目录、文件名和 SHA-256，把路径及摘要保存在本机私有目录，并对项目容器单独执行 [V1](db/V1__isolated_memory.sql) 和限权授权。已有实验库或账号缺少本机配置时拒绝接管。再次启动核对完整摘要，复用本机配置。手动管理时 `python -m local_lab --ui-status` 查看隔离 Qwen 进程状态，`python -m local_lab --stop-ui` 只请求该实例自行退出。请等待返回 stopped 后再重启整个项目。

依据 [ADR-0036](../../docs/10-decisions/0036-isolated-local-ai-storage.md)，Windows 入口显式使用 `--enable-qwen --ui-sessions --remember`。仅在该模式保存合成教师和情景对话。每次写入核对主体版本号，若版本冲突或落库失败则拒绝交付。历史撤销和清除是真实删除，不影响其他身份。临时模拟、独立评测与内容生产均不写该库。备份单独位于 `.runtime/phase2-ui/backup-<uuid>/`，只在无网络的临时 MySQL 容器核对恢复结果，不能覆盖当前用户数据。

运行 `node scripts/dev/local-ai-browser.mjs` 前使用新的合成实验会话。脚本在固定 Web 与管理端口验证授权、取消、恢复、清空及草稿审计，只在 `.runtime/phase2-ui/browser-*/` 留下实验区截图和脱敏结果。追加 `--restart` 会有序重启专属 AI 服务并要求数据库中只有刚生成的一条合成对话，用于隔离备份、恢复及删除核对。命令不打开 Phase 1 生产入口。

工程验证另含以下检查。

- 从根目录执行 `node packages/contracts/phase2-local/generate.mjs --check`、`node --test apps/learner-web/tests/local-ai.test.mjs` 和 `& $py -m pytest -q services/ai-orchestrator/tests`。
- 在本目录执行 `& $py -m local_lab.memory_check`。使用单独的随机实验主体和合成传输，验证真实 MySQL 幂等、重启读回、并发冲突、跨主体隔离、删除及撤销。验证后只保留撤销状态。

### L26 教师课程、会话回放与教学质量

持久化实验的学员可在教师页选一门公开合成课程。只有在选择课程后，`POST /turns` 才携带 `course.code` 和 `course.version`。未选择课程时保留原有 A1 至 B1 合成练习。课程模式按课程等级练习，支持 A1 至 C2。全部路径以 `/internal/v1/local-ai` 为前缀。

- `GET /courses` 只返回本机网关当前公开目录中带本地合成标记的英文课程卡。每页请求 100 条，最多 10 页，课程卡最多 300 条。按 B9 的 `data[]` 与 `meta.nextCursor` 读取，兼容旧服务一次完整返回的 `data.items`。游标失效、重复、分页不完整或来源异常时停止处理，不使用之前的目录。
- 等到模型槽位可用后，通过公开详情核对课程代码、投影、版本和内容标识。单课不传 versionPin，内容服务按当前已发布版本与公开权限核查，所以之前的目录或历史数据不能替代详情授权。只向模型提供标题、等级、目标、展示词汇及语法主题。练习册可无词汇。原题、答案、草稿、用户身份和凭据均不进入检索材料。生成后再次核对，引用摘要绑定当前公开字段和详情的内容哈希。
- `GET /history` 返回独立会话与轮次。点击某一轮时以 `GET /turns/{request_id}` 查看已保存的回答、原模型标识和提示版本，不重新推理。读取、续接和流式交付前都重验来源。课程换版、撤回或无法核验时，历史中的文本、回答和引用均被隐藏，仍允许删除。
- `DELETE /history/{conversation_id}` 删除当前主体所选的整段对话，包括其所有分支及在途任务。删除键和已删请求键的摘要在同一事务保留，重试不会恢复对话。学员页随后重新检查历史和审计。其他对话不受影响。旧的全部清除与撤销接口保持原有语义。
- 真实端验收使用 `node scripts/dev/local-ai-browser.mjs --course`，要求已有受管实验、指定测试学员、可用的合成课程和无同题旧记录。脚本检查来源版本、重载回放、定向删除及删除后再次刷新，不执行整库清空和重启。
- 需要人工读义且已有受管实例时，`node scripts/dev/local-ai-browser.mjs --teacher` 通过学员实验页依次发送两条固定合成教师题。每次都核对请求编号、来源和重载后的回答，再按编号删除本条实验会话并读回审计。只在私有目录保留已交付且通过独立安全筛查的项目，缺失的项目留空。不会重复启动模型，也不会替代七类任务的全量实测。
- 已有受管会话时，`--learner` 检查拦截、在途取消和自由输入重发，按本次生成的编号删除对话。`--admin` 单独检查教研草稿和审计。`--course --backup` 在本次课程回答已持久化时执行单独的非空备份和临时恢复，再删除该条测试会话。以上模式均不重启已有服务。`--teacher --diagnose` 只检查既定反例并记录最终状态，不能替代两题验收。

### 实验库备份证据

新备份在导出前后与隔离还原后各计算一次 `row-digest-v1`。MySQL 先按主体主键、会话序号分别排序，对每一行的业务字段取摘要，脚本只保留整体摘要。比较范围包括同意状态、删除摘要、版本、请求指纹、来源与回答。旧回执仍可通过还原，输出明确标注 `legacy-counts-and-tables`，只核文件摘要、迁移、行数及表状态。新回执缺少部分摘要字段时直接拒绝。各次还原只使用无网络临时容器，单 CPU 和 1536 MiB 内存上限。

### 教学质量评测

在本服务目录执行 `& $py -m local_lab.teaching_check --fixtures` 只验证七条模拟参考与七条输入拦截，无模型推理。真实教学评测另用 `& $py -m local_lab.teaching_check --qwen`。运行前确认 18100 与 18101 均空闲，公开合成课程 `lab.practice.air` 已就绪。命令可从已核对的私有模型配置读取权重位置，使用单实例、单槽、三线程，独立评测不写实验会话库。

真实评测先中断一次在途请求，再分七类各执行一条正向、一条反例和一条输入拦截。逐项报告调用次数、响应时间、分段、引用和语义检查结果。只记录合成样本的派生信号，不记录原始回答。结构拒收、规则未命中和输入拦截分别计数。退出码非零时保留原结果并检查具体原因。词项或译文锚点仅衡量当前样本，需人工核对语义后才能判断教学质量。

教学提示保留 [1.1.0 原版](../../ai/experiments/local-qwen-v1/prompts.json) 与 [1.2.0 修订版](../../ai/experiments/local-qwen-v1/prompts-1.2.0.json)。新版用明确的课程词汇和语法重点引导举例，要求译文保留语境，作文证据只接受输入原句。在这项本机实验中，少于四个英文词的片段不输出练习参考分，只提供反馈并标记需复核。历史回放和审计使用原稿的模型与提示版本。教学评测仍用[同一组样本](../../ai/evals/datasets/local-teaching-1.json)。

[1.3.0](../../ai/experiments/local-qwen-v1/prompts-1.3.0.json) 单独调整教师解释命题、语法依据与否定范围的提示，保留原检查标准。真实评测追加 `--review-tutor` 可在同一模型中另开上下文，复读两条教师样本。复读者看不到预期答案和初次检查结果。状态、耗时和引文准确性单列，不能替代人工审核或改变原评分。

有明确人工校核需求时可再追加 `--keep-tutor`。只保留两道固定合成教学样本的回答及追问，顺序与样本一致。两条均经安全筛查后才写入当前用户私有的 `.runtime/phase2-ui/tutor-review-*.json`。不保存账号、请求编号、会话凭据或用户原文。默认不写此文件。

教师回复和追问还要通过句尾完整性检查。即使模型正常结束且返回了合法 JSON，缺少结句标点、强调符不配对或以引出说明的残句结尾也会触发一次重试。重试仍失败时退回规则练习，正文不进入历史，也不会以流式分段交付。检查只针对新生成的内容，不能替代对解释是否充分的人工判断。

[1.3.1](../../ai/experiments/local-qwen-v1/prompts-1.3.1.json) 进一步将模型的教师输出划分为中文解释、英文例句和追问。三个字段均通过检查后，服务将解释与例句组成已有的 message 字段，保留 retry。旧会话不重新生成或更改原文。

[1.3.2](../../ai/experiments/local-qwen-v1/prompts-1.3.2.json) 的例句优先实验在两项教师样本中都未通过交付检查。[1.3.3](../../ai/experiments/local-qwen-v1/prompts-1.3.3.json) 恢复解释优先，要求解释对应例句中的具体动作，并避免无依据的比较。一次请求最多记录两次结构退件分类，`validation_failures` 只含枚举值。历史恢复仍使用原回答和原提示版本，不把实时诊断作为正文入库。仅在明确需要人工回切时，在受管启动与验收终端指定 `PHRASESTAR_LOCAL_PROMPT_VERSION=1.3.1`。移除后下一次启动恢复默认版本。复用不会改变运行中的提示版本。

受管实例的固定基准检查使用 `node scripts/dev/local-ai-browser.mjs --managed`。也可追加 `--learner` 或 `--admin` 分端运行，分别核 18 项和 3 项。校验程序分开记录版本、退件分类、时延和语义信号。输入拦截须有零调用审计证据，通过的会话按本轮请求编号分别回放和删除。

从 1.4.0 起，普通 `--with-ai` 不提供固定复习快照。优先使用独立 `--qwen` 跑完整的 14 项生成及 7 项拦截。若需从浏览器复核固定测试集，只能为独立临时验收进程同时设置 `VITE_LOCAL_AI_BENCHMARK=1` 和 `PHRASESTAR_LOCAL_AI_BENCHMARK=1`，在启动界面、编排和执行 `--managed` 的进程里保持一致。该模式仍需本机登录和授权，只接受绑定的 beta 身份发送三个固定标识。服务校验题集摘要后自行取样，脚本按原始完整输入重新计算摘要后才评分。页面不会替换正式建议请求的内容。验收结束后移除两个标记，并按既有受管流程恢复普通实例。

[1.3.4](../../ai/experiments/local-qwen-v1/prompts-1.3.4.json) 增加了教师输出检查。情态动词的直接释义若把禁止、许可和无义务混为一谈，或作出无依据的强弱比较，会触发一次重试。检查只识别明确表达，不能证明任意解释的正确性。原回答不会被改写成预设答案。第二次仍未通过时只返回降级结果，未通过的正文不会写入记忆或发送给浏览器。该检查与原有样本的关键词命中统计分开记录。

[1.3.5](../../ai/experiments/local-qwen-v1/prompts-1.3.5.json) 绑定了单独编写的[本机语法教学要点](../../ai/experiments/local-qwen-v1/teaching-grammar-1.json)。服务先从回环公开投影确认当前课程的授权、版本和哈希，再按等级和语法主题完整标题核对要点。匹配时只向模型提供要点标题和短说明。不按题目内容选择，不读取待审原稿、判分、选项或题库讲解。若没有精确匹配，只使用当前课程已经允许的字段。课程与教学要点分别标明来源。

旧会话只核已绑定的课程。引用过独立要点的会话会额外核对要点编号、版本与摘要。文件撤除或内容变动时，旧引用与回答不再可读。只有结论、示例标签或原样复述请求的解释会触发一次重试，仍失败则不交付正文。断句、语义和关键词检查都有局限，须另行审读。

质量验收追加 `--managed --keep-tutor` 会把固定教师样本已交付的回答按 `positive`、`counterexample` 区分保存在私有目录。未交付的条目留空。如果两条均未交付则不写文件。该模式不保存任何账号或令牌。已知 403、429 与课程撤回交互可用 `--ui-errors` 在独立浏览器上下文中模拟，验收结果标注为 `SIMULATED_TRANSPORT`。

[1.3.6](../../ai/experiments/local-qwen-v1/prompts-1.3.6.json) 对新生成的追问增加模型侧疑问句格式约束。追问必须是一个直接英文问句，以英文问号结束。句子未结束、末尾标点错误和非直接问句结构会分别记录。专用浏览器验收 `--teacher` 也会对两条固定样本分开保存已交付字段，未通过安全筛查的条目不保留原文。

[1.3.7](../../ai/experiments/local-qwen-v1/prompts-1.3.7.json) 保持 1.3.6 的首轮提示和原评测集。在直接问句中，若倒装后缺少主语且后面明显是动词及其补语，记录 `question_subject`。重试时要求模型从自己例句中的人物、动作或条件出发提问。主语疑问句、引用术语和可能的名词短语不依此规则退件。检查覆盖有限，自动通过不表示所有问句都自然或语法正确。

### L44 本人建议与教研草稿

[1.4.0](../../ai/experiments/local-qwen-v1/prompts-1.4.0.json) 的学员页只在用户主动查看后请求本人的专项测试进度。待复习题按语法、词汇和阅读分组，累计错次含订正时的再次答错，到期数以服务端状态为准。未作答、超时、已掌握的题不作为缺口。没有待处理项目时不生成建议。用户选择时间并确认汇总后，页面和代理都会复核本人数据。版本、数量或到期状态改变时需重新确认。拒权、网络异常和错误数据均不能视为无错题。

模型只接收技能代码、未掌握题数、累计错次、到期数及标记和时间预算。原题、作答、身份、日期和版本不进入模型输入。来源与本次确认保存在当前实验会话，可撤回建议，不写学习计划、正式成绩或长期记忆。[1.4.1](../../ai/experiments/local-qwen-v1/prompts-1.4.1.json) 要求以中文说明建议，可在其中使用英文例句。只有英文或缺少中文解释时重试一次，仍不通过则退回规则练习。

在已授权的本机普通实验中，从根目录运行 `node scripts/dev/local-ai-browser.mjs` 加下列单个选项。

| 选项 | 验证范围 |
|---|---|
| `--review-account` | 本人的真实专项汇总、确认、模型建议、撤回及原进度不变 |
| `--review-empty` | 另一名无专项错题的合成身份，仅查看，无模型提交 |
| `--review-errors` | 单独模拟拒权、网络故障与确认后进度变化，验证无模型提交 |
| `--prepare-review-sample` | 仅限专用合成账号且专项历史完全为空时，通过正常页面新作一份短卷，保留一处错答。会产生真实专项记录 |
| `--draft-once` | 首次由合成教研用户预检并确认创建一份真实待审草稿。已有该来源草稿时拒绝 |
| `--draft-replay <编号>` | 同一实验进程中重新打开原稿、按相同键重放，核对版本未增、原稿未改和普通学员无权读写 |
| `--draft-read <编号>` | 重启后只读内容库状态与脱敏哈希，不要求实验会话里的原文仍可用 |

教研入口只走 B9 单条建稿。授权来源为待审的 `LOCAL-EN-AI-V1`，许可为 `PENDING-REVIEW`。内容库保存结构化词条和例句，阅读正文、选项、答案和段落依据由内容服务封闭保存。解析仅保留摘要，原文可在本次实验中复制。编辑者读回不会返回受保护的原文与答案。验收脚本另用本机只读事务比较指定草稿的 25 个字段摘要与公开投影数，不输出正文或身份。清空实验记录不会删除已保存的内容库草稿。

### 本机实验代理

- 仅在显式开启的开发环境使用 `--ui-sessions`。它通过项目权限工具把当前用户独占的临时随机凭据写入 `.runtime/phase2-ui/sessions.json`。如已有同名文件则拒绝覆盖。代理只在服务端按合成身份读取，不将凭据嵌入页面、构建文件或日志。禁止代理放宽来源、身份和请求路径限制。
- HTTP 请求规则同下方第七批说明。使用 [OpenAPI](../../packages/contracts/phase2-local/openapi.json) 的 `Turn` 输入结构，允许 1 至 320 字符自由合成文本。模型来源为 `qwen4-35b-a3b-local`，模拟来源为 `fixture-v1`。两种响应的 `synthetic` 均为 true，表示输入范围。模型不会回退到模拟回答。失败返回 `DEGRADED` 和规则练习标志。
- 模型原始 SSE 在服务端消费。客户端先收到 `state`，推理中仅发送 `progress.fragments` 计数。完整回复通过结构、证据和风险检查后，发送多个 `delta.chunk` 和一个 `final`。断开在途连接或调用取消接口会释放请求。未验证输出、推理过程和模型访问凭据均不会下发。
- `GET /knowledge` 查看仅用于实验的[合成教学片段](../../ai/experiments/local-qwen-v1/knowledge.json)。教师按等级、词项命中数取最多两条，`source_ids` 记录传给模型的来源。未取得授权的草稿、测验答案和真实账号数据不参与检索。
- `GET /history` 返回当前合成身份已完成的教师与情景对话。续接时最多携带最近两轮，单会话上限八轮。调用 `DELETE /history` 即取消在途任务、清除回复和实验审计，仅保留防止重试复活已删数据的幂等摘要。调用 `DELETE /consent` 后同时禁止检索和继续练习。没有 `--remember` 时记录仅在本进程有效。
- 使用 [学员实验页](http://127.0.0.1:18180/writing?localAi=1) 和 [教研实验页](http://127.0.0.1:18181/dashboard?localAi=1) 需先登录对应的合成身份。网关逐次确认会话有效、成人与协议资格和所需权限。开发代理使用 `node scripts/dev/local-ai-proxy.mjs --bind` 绑定已注册的实验身份，Windows 启动入口自动执行。未开启开发模式时仍显示普通首发页面。

### 第 13 批合成队列

[题材](../../ai/experiments/local-qwen-v1/topics.json)按顺序交给模型。仅接受明确的本地合成主题。每份稿件经结构、原文证据、例句、译文完整性初筛、重复筛查、句长检查和打乱选项的盲答。盲答使用同一模型的独立请求，隐藏标准答案、讲解和目标级别。模型可能漏译或误判，仍须另行语言、难度和权利复核。

通过初筛后才写入 `.runtime/phase2-drafts/<摘要>.json`，摘要包含题材、提示词和筛查版本。只写新文件，不覆盖已有缓存。再次运行逐条重验并复用有效缓存，仅重试缺少结果的条目。异常缓存会报错，保留原件。只有当前队列报告的 `pending` 计入本次待审量，历史版本文件不计入。所有稿件固定为 `PENDING_REVIEW` 和 `allowsLearning=false`，不写业务库，不授予使用权，不触发发布。

[实验提示词](../../ai/experiments/local-qwen-v1/prompts.json)和[真实评测集](../../ai/evals/datasets/local-qwen-1.json)按实验版本保存。评测检查结构、指定语言现象和场景行为，通过率不等于整体教学准确率。出现结构错误、敏感内容、拒绝重试、泄露或错误回退时应停止采用相关候选，并保留失败信息。

### 第 13 批词汇队列

[提示规则与首批选词](../../ai/experiments/local-qwen-v1/lexical.json)和[后续队列](../../ai/experiments/local-qwen-v1/queues/frequent-02.json)只接受合成场景。每组三个词，每词两个不同语境。先从根目录按上文确认虚拟环境。下面的检查不会加载模型，检查结果的 measured 为零。缓存文件数量只说明文件存在，不代表通过审核。

~~~powershell
$py = (Resolve-Path .runtime/phase2-venv/Scripts/python.exe).Path
Push-Location services/ai-orchestrator
try {
    & $py -m local_lab.lexical --inspect
    & $py -m local_lab.lexical --check-edits
    & $py -m local_lab.lexical --queue frequent-02 --inspect
    & $py -m local_lab.lexical --queue frequent-02 --check-edits
    & $py -m pytest -q tests/test_lexical.py
} finally { Pop-Location }
~~~

队列须有版本、唯一批名、DRAFT_ONLY 状态和 en-US 语言。每行给出词头、词性、中文义、级别和两个英文情境。启动前全量检查词头冲突、场景重复、级别和敏感内容。编辑后的例句逐条检查长度、标点、重复、双语混杂和目标词遮空。盲解输入仅含遮空句、中文提示和三选一词表。必须保留中译。未能遮去词头的例句不计入盲解分母。模型评估属于同一模型的另一次请求，还要按[独立解题说明](../../scripts/content/README.md#l13-双语例句与新课候选)交给独立复核人。

模型批处理要求使用上文 Windows 模式已校验的私有模型配置。不要与 UI 实验实例或高负载联调同时启动。单进程以低于常规的优先级、三个线程和一个推理槽运行，固定端口须空闲。下面示例只处理首批的第一组三词。去掉 limit 可按顺序继续整批，limit 表示从队首开始核对的批数，包括缓存命中。已有首批缓存时，建议先用 cached-only 离线检查，缺件会明确报错。

~~~powershell
pnpm ports:check -- --service ai-orchestrator
if ($LASTEXITCODE) { throw 'ai-orchestrator occupied' }
pnpm ports:check -- --service qwen-local
if ($LASTEXITCODE) { throw 'qwen-local occupied' }
Push-Location services/ai-orchestrator
try {
    & $py -m local_lab.lexical --resume --limit 1
    if ($LASTEXITCODE) { throw 'Lexical batch failed' }
    & $py -m local_lab.lexical --review-edits --resume --limit 1
} finally { Pop-Location }
~~~

在同一服务目录的另一终端执行 `python -m local_lab.lexical --pause` 可让当前请求完成后暂停。显式的 `--resume` 清除暂停标记。使用 `--cached-only` 替换 `--resume` 只重验缓存，不清除暂停标记。断点文件限当前用户读取，位于 `.runtime/phase2-lexicon`。键包含批次内容、版本、提示和契约，订正稿盲解还绑定具体例句。缓存异常保留原文件，拒绝自动覆盖。仅报告候选和退回理由，永不自动写入正式内容库。

## 第七批本地模拟

这个独立实验只接收合成样例。Phase 1 的应用、网关和 15 个运行服务都不会加载它。没有供应商调用、真实用户会话、正式评分、支付或业务库写入。设计见 [Phase 2 约束](../../docs/06-design/v2-980plus/05-Phase2-AI成人高级能力功能设计.md)、[ADR-0005](../../docs/10-decisions/0005-python-ai-orchestrator-retained.md)。

### 运行

从仓库根目录使用 Python 3.11 执行以下 PowerShell 命令。只有安装依赖时需要访问包仓库。

```powershell
py -3.11 -m venv .runtime/phase2-venv
$py = (Resolve-Path .runtime/phase2-venv/Scripts/python.exe).Path
& $py -m pip install -r services/ai-orchestrator/requirements.txt
& $py -m pip check
pnpm ports:check -- --service ai-orchestrator
Push-Location services/ai-orchestrator
try {
    & $py -m pytest -q
    & $py -m local_lab.evaluate
    & $py -m local_lab.live_check
} finally { Pop-Location }
```

离线评测在进程内按 [local-english-1](../../ai/evals/datasets/local-english-1.json) 回放参考输入，核对预期字段、降级原因与 [独立 OpenAPI 契约](../../packages/contracts/phase2-local/openapi.json)。真实端口测试先独占 `127.0.0.1:18100`，验证相同样例、SSE、断开取消和脱敏审计，结束后关闭。端口被占用即退出。两种模式均在内存生成随机测试凭据，不输出到终端。

### 交互边界

如需单独调试，使用 `python -m local_lab --enable-fixtures`。仅为需要的合成身份向本进程注入 `PHRASESTAR_FIXTURE_ALPHA`、`PHRASESTAR_FIXTURE_BETA`、`PHRASESTAR_FIXTURE_EDITOR`，使用各不相同的随机值（例如 `secrets.token_urlsafe(32)`）。不使用真实账号、IAM Token 或供应商密钥。模拟已同意的成人学习者与编写者，只有编写者可以取回内容草稿。未启用、凭据缺失或来源非本机时不提供服务。HTTP 调用示例见 [评测器](local_lab/evaluate.py)。

- 基址为 `/internal/v1/local-ai`。每次请求带 `X-Local-Session`，写请求带独立的 UUID `Idempotency-Key`。相同请求重试复用请求标识，改动参数会冲突。禁用跨域浏览器调用。
- `POST /turns` 提交基准集中的合成输入。读取 `GET /turns/{request_id}` 或订阅 `/events`。只对通过输入、输出、原文证据与结构校验的模拟响应分段发送。中断后从同一会话、同一课程目标下已完成的 `previous_id` 续接，至多八轮。超出样例范围时退回规则练习。
- `DELETE /turns/{request_id}` 取消未完成的请求，`DELETE /turns/{request_id}/suggestion` 撤销复习候选。撤销同意使用 `DELETE /consent`，自动取消在途请求并删除该会话记录。模拟记录只保留在单进程内存，重启后清空。
- `GET /audit` 只显示本会话的随机请求标识、状态序列、类型、版本、耗时和模拟用量。每次尝试按输入字符数加 20 个单位计费，默认每会话 10000 单位、最多四个在途请求。连接失败、超时或结构错误最多重试一次，内容安全命中不重试。安全规则仅覆盖合成风险样例。
- [提示词版本](../../ai/experiments/local-v1/prompts.json) 与样例集、提供方和契约一起回放。改版本时保留原件和评测预期。三档草稿仅供 L08 的 `scripts/content/check-ai-draft.mjs` 检查，不能授予内容许可或自动发布。

这些测试能验证程序分支、字段和状态变化。自由对话质量、正式模型时延与费用、真实设备权限、在线审核、RTC、真实发音、持久审计和生产灰度仍需另行实施和验证。
