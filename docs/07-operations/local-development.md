# 本地开发

[R5 预览](../takeover/r5-20261212/README.md) 的本机容器和数据卷已于 2026-12-24 删除，`~/.local/share/phrasestar-r5` 只留测试证据，`./r5 start` 不能再用。端口 18190 至 18193 仍为它登记。

> 本页只讲启动和测试操作。任务与进度看[项目状态](../STATUS.md)。

目标是用合成数据启动 Phase 1 的四个前端、15 个 v2 服务及其基础设施。运行就绪不代表业务功能全部验收；当前实测与剩余门禁见 [2026-10-06 验证记录](local-environment-verification-2026-10-06.md)。

## Mac 本机人工验收

仅适用于已配置的这台 Mac。打开 Docker Desktop，确认上下文为 `desktop-linux`。在桌面「语学星本机验收」中按需双击以下命令。

| 入口 | 用途 |
|---|---|
| 1 启动并打开 | 停止状态先按本机授权对实际启用的 23 个固定端口逐一跑 `pnpm ports:check --service`。冲突时停止并报告占用者。只启动 `phrasestar-mac27`，等 15 个后端和四端就绪后打开专用 Chrome。重复使用会重新打开入口。 |
| 2 检查状态 | 就绪时显示 19/19。若环境只启动了一部分，先用 3 停止，再用 1 启动。 |
| 3 停止并保留数据 | 先关闭专用浏览器。只停止该项目的应用、依赖和网络容器，保留卷、样本及归档。 |
| 4 新增一组学员 | 确认后生成一组 8 名新合成学员，含未开始、部分完成、已完成、时长档位和一次性注销样本。整组完成后才切换入口。原账号及学习记录保留。 |

四端固定在 `127.0.0.1` 的 18180（学员 Web）、18181（后台）、18182（官网）、18183（移动 H5）。网关为 18070，IAM 使用 18087 的 TLS。登录请使用上述专用窗口，只在该配置中固定本机测试证书。切换身份前退出，避免覆盖别人的验收进度。普通 HTTP 入口不注册 PWA，离线安装检查使用独立的 HTTPS 预览且测试结束即停。

本机目录在用户私有数据区 `~/.local/share/phrasestar-mac-uat.*`，含候选代码、构建包、独立配置、脱敏结果及私有凭据。不要上传、同步或打包整目录。遇到失败先看本机 `logs`，仅将脱敏信息填入[问题表](../takeover/DEV-TO-UAT-20261212.md#怎么记录)。在另一台电脑上仅拉代码无法直接复用这套桌面入口。

如需回退，先用 3 停止验收栈，确认 22 个容器已停止。保留新卷和新学员的快照。旧 `phrasestar-lab` 的 8 个原卷及原包未改，确认端口空闲后才能单独启用旧版本。不要将旧服务指向升级后的库。若原卷不可用，在另建的空卷中按本机 `backup.json` 核对 8 份冷备摘要和挂载关系，再恢复和比对。不要执行全局清理、删除卷或重放旧积压。

## 工具与环境

版本以 `config/toolchain-baseline.json` 为准：Node 20.19.5、pnpm 10.19.0、Java 25、Maven ≥3.9.9、Docker ≥28、Compose ≥2.40、Chromium ≥151。支持 Windows x64、Linux x64、macOS arm64/x64；本轮实际验证 macOS arm64。`CHROME_PATH` 可以指定浏览器可执行文件，macOS 也会检测 `/Applications` 和用户 Applications 中的 Chrome。

```sh
pnpm install --frozen-lockfile
pnpm p1r:toolchain:check
pnpm p1r:ci:check
```

Docker Desktop 必须已启动。移动 H5 和 `build:app` 的 uni-app 资源构建可以先做；原生安装包、系统安全存储和设备验收另需 HBuilderX/原生打包基座、签名与对应设备工具，不能据 JS 资源构建称原生验收通过。

macOS 的 iOS 测试需要完整 Xcode，打开 Xcode 完成许可及首次组件安装并安装 iOS Simulator runtime；Command Line Tools 不足。Android 需要 command-line tools、platform-tools、SDK platform、build-tools、emulator 和 arm64（Apple Silicon）系统镜像。本轮安装 Android API 36 / build-tools 36.0.0。将 command-line tools 放在同一 SDK 的 `cmdline-tools/latest` 下，避免 avdmanager 在另一个 SDK 根目录查找镜像。

```sh
export ANDROID_HOME="$HOME/Library/Android/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
pnpm native:check -- --android
pnpm native:check -- --ios
```

原生检查是独立、失败即退出非零的工具检查，不替代设备测试，也不降低 Web/v2 工具链门禁。跨平台开发时只选择所在平台的原生检查。如果安装 Xcode 后系统 Git 也报许可错误，应先完成 Xcode 首次设置；不能把已有 CLT 当成 iOS 环境完成。

## 首次启动

### Windows 本地验收

#### 在这台已准备好的机器上体验

先用 `pnpm local:windows status --with-ai` 看是否已经启动。只有在服务和模型都已停止时才运行 `pnpm local:windows start --with-ai`。已启动时直接运行 `pnpm local:windows open learner`，在独立的本机浏览器窗口登录。学员与后台都用各自测试账号文件中的 `identifier`、`password` 字段。文件仅在本机当前用户目录下读取，不要复制到文档、聊天或命令行参数。

| 入口 | 测试身份 | 可操作的第一步 |
|---|---|---|
| `open learner` | `.runtime/local-accounts/learner.json` | 进入今日任务，点开任务后单独启动有效计时。新学员也可从注册开始 |
| `open h5` | 可用同一学员 | 打开今日任务或报告，查看另一端已提交的进度；顶层地址需保留 `#` 后的路由 |
| `open admin` | `.runtime/local-accounts/editor.json` | 查看内容编辑、题集版本与待审材料。专用审批权限按[受控入口](#本机受控入口)另行准备 |
| `open site` | 无须登录 | 浏览公开课程目录。站点不收集账号密码 |

表内 `open` 命令均带 `pnpm local:windows` 前缀。要进行新的实验时，先在对应角色的窗口登录，再进入下表的入口。普通浏览器首次访问时可能尚未信任本机 IAM 的 TLS 证书。受管打开命令只为本机实例配置相应的公钥指纹，不需要调整系统证书或关闭证书校验。

已有依赖、数据库和 JAR 时用 `pnpm local:windows start`，接着运行 `pnpm local:windows status`。首次安装在空环境使用 `pnpm local:windows start --bootstrap`，先核对下方准备条件。命令会检查端口、TLS、Docker 和健康状态。对非本工具启动的进程只报告冲突。日常 `pnpm local:windows stop` 只关闭本会话的应用，`stop --infra` 额外停止本次拉起且身份匹配的容器，保留数据卷。重新构建前停应用。

受管启动就绪后，执行 `pnpm local:windows open learner`、`open h5`、`open admin` 或 `open site`（各条均加 `pnpm local:windows` 前缀）。工具用 Edge 的独立配置目录和当前回环 IAM 证书的公钥指纹打开页面，不改系统信任、不代填账号。用 `pnpm local:windows open --verify` 无界面检查四个入口和 IAM 公钥是否可读。测试账号在 `.runtime/local-accounts/`，仅在相应的本机入口使用。

用 `pnpm local:windows backup` 备份本地 MySQL，`pnpm local:windows verify-restore <备份编号>` 在隔离的临时 MySQL 检验恢复，不覆盖工作库。备份不含 Redis、Kafka、MinIO。日志、备份及合成账号均留在忽略目录 `.runtime/`，不要上传。

Windows 受管启动在 JVM 启动前核对本机 IAM 材料。首次迁移从旧目录按同卷移动到 `%LOCALAPPDATA%\PhraseStar\workspaces\<工作区摘要>\r3-iam-tls`，逐文件核对并限制为当前用户。证书有效期不足或等于 24 小时时，停栈后正常启动会续期，保留签名身份、公钥指纹和相邻的旧版本。若两处同时存在、材料缺失或检测到链接，启动会停止。请保留原件，在停栈状态核查来源和权限，避免重新生成身份。详见 [IAM 回环证书](../../scripts/redesign/r3-local-https/README.md)。

#### 四卷冷备、恢复与空库演练

仅用于这套 Windows 本机工程。要求专用依赖全部健康，没有其他程序连接业务卷。使用维护窗口，先结束浏览器测试和本机推理，运行 `pnpm local:windows stop --with-ai`（无实验用 `stop`），保留四个基础容器运行。不要附加 `--infra`。下列操作会临时停止这四个容器，由演练程序在退出前按原容器 ID 启动并等待健康，应用另行启动。每次演练独占生命周期命令，失败先核对控制台和本机记录，禁止改端口、清库或移除已有卷来重试。

| 命令 | 用途 |
|---|---|
| `pnpm local:windows cold-backup` | 依次只读归档 MySQL 8、Redis、Kafka 日志目录和 MinIO 数据。逐卷比较并记录归档摘要和镜像 ID，返回新的冷备编号 |
| `pnpm local:windows verify-cold <冷备编号>` | 验证四个归档，只恢复进同镜像、新项目的空卷。比较数据，启动 15 个服务、四个前端。用新合成身份核对注册至定级和首日计划 |
| `pnpm local:windows verify-fresh` | 使用空卷和原固定回环端口执行首次依赖准备、构建、迁移、启动和同一业务抽查。演练结束的副本保留为停止状态 |
| `pnpm local:windows start --experience` | 从原容器和数据卷重新启动，另行读回既有账号、课程和报告。若需 Phase 2，按下文改用 `--with-ai` |

冷备在 `.runtime/windows-local/cold-<编号>/`，只能在本机保管。验证结果在同目录上级的 `yx-rehearsal-<编号>/verified.json`。恢复命令不会覆盖原工作卷。冷备不包含独立 AI 库、一次性邮件、单独的凭据目录、模型或源码，AI 实验另用 `backup --with-ai`。

本机 TLS 启动器的 `local + local-real` 组合只在 IAM 的 auto 策略下提供明确标注的本地测试正文，版本 `local-acceptance-v1`。设置 `IAM_LOCAL_ACCEPTANCE_DOCUMENTS=false` 可关闭，显式 control-plane 仍只读真实发布配置。启动器同时启动 IAM、learner、assessment 时，为同次启动的两个客户端分别创建临时凭据供实时同意复核和定级判分。分开进程启动时须自行配对客户端凭据和 IAM 的摘要，不要关闭同意复核。烟测只为 IAM 读本地证书，其他目标不增加信任。

以下命令只用于开发者自己的合成验收环境。它们通过本机 IAM 注册、登录及撤销当前会话，其他调用都走 Gateway。合成登录资料只留在 `.runtime/local-accounts/`，用不同名称建立独立样本。已签署的账号重跑不重复签署。

```powershell
pnpm local:learner visitor
pnpm local:first-day learner 15
pnpm local:first-day learner45 45
```

第一条停在未确认状态。后两条模拟成人确认，校验三份测试正文与摘要后签署、保存目标、逐题定级、验证首题幂等与讲解、生成并复查计划和今日队列。相同名字复用原时长与会话。换新空库时另取名字。请勿在生产、共享或已有正式政策的环境使用。后台需要先按上面的注册方式建立独立合成账号，由有权的开发者按照[超级管理员流程](../STATUS.md)仅在当前项目本机授权。测试结束后确认测试权限的保留范围，取消启动参数不会撤销既有授权。

### 本地课程与教研预览

课程、登录夹具和体验开关只供隔离测试。不要把导出的材料、账号、音频或证书放到网站目录。

1. 用 `pnpm local:learner editor` 注册一个全新合成账号。在登录端退出后，使用 `pnpm local:windows stop` 停止本工具管理的应用。如需让此本机账号成为可写编辑，在新的 PowerShell 进程中运行下列命令。该账号会获得平台管理员权限，授权持久化在该本机 IAM 数据库。生产和共享环境不要执行。

```powershell
$env:IAM_PLATFORM_ADMIN_IDENTIFIER = (Get-Content -LiteralPath .runtime/local-accounts/editor.json -Raw | ConvertFrom-Json).identifier
$env:VITE_LOCAL_PRACTICE = '1'
pnpm local:windows start
Remove-Item Env:IAM_PLATFORM_ADMIN_IDENTIFIER, Env:VITE_LOCAL_PRACTICE
```

2. `node scripts/content/local-curriculum.mjs --export-review .runtime/review.json --with-reading-evidence` 导出新的只读审核包。使用新的文件名，命令拒绝覆盖已有文件。按下文证书说明在专用浏览器中登录 [内容与审核](http://127.0.0.1:18181/content)，选择“教研预览”并载入该文件。前端只在本机 dev、有内容写权限时加载预览，关闭即清空，试答不影响学习记录。参见[候选内容说明](../../scripts/content/README.md)。
3. 后台 [题目与练习](http://127.0.0.1:18181/items) 的批量导入支持 JSON、JSONL、Excel 导出的 UTF-8 CSV。列名为 `kind,stem,fields`，可追加 `sourceCode,licenseCode`，fields 填 JSON 对象。1 至 100 条，最多 2 MiB。先预检，再确认。编辑后须重新预检。按下方前两行准备独立环境后，体验模式下可直接选择 .xlsx。只接受一张工作表，文本单元格，拒绝公式、宏、外链和隐藏行列。转换由后台的回环开发服务器在内存处理，不发往模型、不保存原文件。题目预检和入库仍经网关。用最后一行单独离线转换时，输出目录需支持硬链接。

```powershell
py -3.11 -m venv .runtime/xlsx-venv
& .runtime/xlsx-venv/Scripts/python.exe -m pip install -r scripts/content/xlsx-requirements.txt
& .runtime/xlsx-venv/Scripts/python.exe scripts/content/xlsx_to_jsonl.py input.xlsx .runtime/questions.jsonl
```

4. `node scripts/dev/local-content-import.mjs` 通过 Gateway 逐批预检词条和普通条目，**单篇阅读没有 dry-run API**。加 `--drafts` 才实际创建，包括阅读单稿；`--sample` 只处理前八条和一篇阅读。仅在已经核实前 N 个导入顺序单元完全一致时使用 `--after-days=N`。每 20 次管理请求暂停 61 秒。相同批次重试复用幂等键。中途失败检查行号和版本，不清库、不改版权。完整导入后用 `node scripts/content/check-local-drafts.mjs` 验证。候选没有学习授权，不能将空公开目录判作入库失败。
5. 编辑阅读时，在内容配置里提供同一版本的 `readingArticle.blocks` 和 `gradableQuestions`，每题可指定依据段落。不给学习端返回答案规则。编辑回读隐藏的材料时，普通保存会请求按最新版本保留私有题目和文章。显式重新提交这两类字段属于完整替换，务必核对原稿。旧数据的段落依据不会通过迁移自动补写。

#### 已复核的独立草稿包

本机增量包使用单独的来源编号和词包，只有创建新草稿的能力。教研候选统一保留 PENDING-REVIEW，未开放给学员。只使用本机合成教研账号。所有命令都应在项目根目录执行。

1. `node scripts/content/lexical-coverage.mjs --dictionary` 统计词条、原创双语句和原课程。`node scripts/content/check-usage-reviews.mjs --strict` 验证本机持有的逐卷独立答题记录；未核的增量不可导入。
2. `node scripts/content/practice-workbooks.mjs` 检查分级阅读与语法增量，用 `--blind a1-01` 生成只含题面和版本摘要的独立试卷。在 `.runtime/editorial-workbooks/a1-01.answers.json` 保留该版独立答卷的 revision 和 answers（按顺序记录选项字母）。用 `--check a1-01` 比对。版本有变需重新复核。另有 `node scripts/content/workbook-preflight.mjs --dry-run a1-01`，只对练习与语法点执行接口预检，不为阅读单稿模拟预检。
3. 对固定批次运行 `node scripts/content/reviewed-intake.mjs --preflight workbook a1-01` 或 `node scripts/content/reviewed-intake.mjs --preflight dictionary essentials-04`。用返回的 signature 锁定输入、原料和盲审版本。确认是预期的新增包后运行 `node scripts/content/reviewed-intake.mjs --drafts workbook a1-01 <signature>`。词典相应换成 `dictionary essentials-04`。操作只通过网关，按条目提交与读取。签名、版本、内容或归属不符即停止。只有 PENDING 授权的全新阅读草稿会使用单稿接口。
4. 用 `--verify` 取代 `--preflight` 独立只读核对已入库记录，不传 signature。中途超时时先核实实际已写入的记录，使用原版本、原摘要重试。工具跳过逐字段已匹配的条目，并拒绝覆盖既有差异。通过 `node scripts/content/check-local-drafts.mjs` 额外核实原 2250 行。不要同时让多个任务操作同一个教研身份。
5. 增补用法用 `usage a1`、`usage a2-part1`、`usage a2-part2`、`usage b1`，扩展课用 `course advanced`、`course pilot`、`course frequent-02`、`course upper-03` 替换第 3 步的类型和批号。扩展课还需 `lexical-review.mjs` 对应的词义、课程及听力文本三组盲解一致，答卷在 `.runtime/phase2-lexicon/`，准确文件名参见 `reviewed-intake.mjs` 的 courseReviews。听力文本通过不代表音频实测通过。实际写入和逐批预检每次至多 40 条。原词头与用法包不重复计数。`node scripts/content/check-reviewed-intake.mjs` 只读复核本机全部已锁定版本，含只预检未完成的包，报告需补验的摘要。
6. 用回环开发栈登录后台，访问[示例词包](http://127.0.0.1:18181/lexemes?localPack=VOCAB-EN-LAB-ESSENTIALS-04)、[用法补充](http://127.0.0.1:18181/lexemes?localPack=VOCAB-EN-LAB-USAGE-A1)或[示例练习包](http://127.0.0.1:18181/items?localPack=VOCAB-EN-LAB-WORKBOOK-A1-01)。其他批次使用预检返回的同类包代码，不能由查询参数授权。`node scripts/dev/local-draft-pack-browser.mjs --verify` 用只读浏览器检查三份样例，含真实翻页。

### 本机集成试学

仅用于本机专用验收库、合成账号及测试内容。服务默认路径保持首发限制。执行前备份，保留备份号。受管重启须先关本次实验模型，避免 18100/18101 冲突。四端由本机启动器管理，已有基础容器不重建。

```powershell
pnpm local:windows backup
pnpm local:windows stop
$env:MYSQL_RUNTIME_MODE='docker'
$env:MYSQL_COMPOSE_FILE='infra/docker/docker-compose.dev.yml'
$env:MYSQL_COMPOSE_SERVICE='mysql'
foreach ($owner in @('content-service','learning-service','assessment-service','notification-service')) {
  node scripts/database/reconcile-owner-schemas.mjs --apply --service $owner --migrations-only
  if ($LASTEXITCODE) { throw '请先核对迁移历史' }
}
pnpm services:build -- --service "api-gateway,iam-service,content-service,learning-service,assessment-service,notification-service,media-service"
if ($LASTEXITCODE) { throw '本机集成构建失败' }
pnpm local:windows start --experience
```

上述迁移仅适用于已记录历史的本机库。新空环境按首次启动流程。`--experience` 打开本机合成定级、正式练习页计时、课程与技能练习室，不启动大模型。常规启动不启用这些开关。端口被其他进程占用时先查来源。退出实验用 `pnpm local:windows stop`。

1. `node scripts/dev/local-course-release.mjs --publish-synthetic 1` 验证一个单元，随后可改为 90。固定使用独立合成副本和四个专用临时权限，逐步复验已完成的版本，遇到限流等待后重试。若非正常终止，检查四个本地课程账号临时授权。不得把本机合成用途授权、机器审核动作或 PUBLIC 测试投影当作正式凭据。原稿用 `node scripts/content/check-local-drafts.mjs` 对账。
2. 已具备本机 editor 账号时，`node scripts/dev/local-placement-editions.mjs --verify` 创建并激活受控合成题集；`node scripts/dev/local-placement-browser.mjs` 验证后台另存草稿和浏览器回读。手动操作入口在[题目与练习](http://127.0.0.1:18181/items)的“定级题库”。导出文件含答案，仅供本机教研。
3. `node scripts/dev/local-first-day.mjs curriculum45 45` 创建合成学习档案，`node scripts/dev/local-today.mjs curriculum45 --share` 完成所分配任务并核验报告。再次运行使用原会话与完成记录。测试账号在 `.runtime/local-accounts/`，切勿复制到仓库。
4. 单独回归讲解用 `node scripts/content/local-course-explanations.mjs --import` 和 `node scripts/content/local-course-explanations.mjs --verify`。回退测试用 `node scripts/dev/local-course-release.mjs --lifecycle`，新建独立副本后下架，不下架在用试学单元。
5. 连续学习测试先执行 `node scripts/dev/local-curriculum-fixtures.mjs --prepare`。仅在测试终端中，把返回目录设为 `LEARNING_CURRICULUM_CLOCK_DIRECTORY`，设置 `LEARNING_CURRICULUM_CLOCK_ENABLED=true` 后重启体验模式。限定两个已验证的新合成主体，偏移只增不减，0…89；不动操作系统、IAM 或测评时钟。运行 `node scripts/dev/local-curriculum-browser.mjs <编号> 1 --place`，再按 14、30、90 指定结束日（省略 --place）。每档结束用 `node scripts/dev/local-curriculum-audit.mjs <编号>` 对账。普通体验请在没有这两个环境变量的终端启动。

6. 30 和 45 分钟用 `node scripts/dev/local-curriculum-fixtures.mjs --prepare-30-45` 单独建立两名测试主体和目录。分钟预算版须分别用 `--prepare-minutes` 和 `--prepare-minutes-30-45` 创建，后续浏览器命令加 `--minute-budget`。模拟日不能用来检验真实的跨日壁钟。

   专用长测因关机跨自然日时，先核对 verified-days.json、day.txt、已结算回执及未完 session。若会跳日，可在应用停止期间给对应的测试目录添加 `paused-seconds.txt`，写入应从测试进度扣除的累计停机秒数（非负整数，上限为 day.txt 乘 86400）。仅在启用时钟并启动时读取，作用于该目录的两个合成主体。先算清启动后北京时间加原偏移再减暂停秒数仍落在未完成日，且晚于最后一次业务写入。保持原 day.txt，不改变操作系统、IAM 或其他账号的时间。先在原进度上跑到未完成的这一天，对账无误后再续跑。普通体验栈不需要这些配置。
7. 计时验证用 `node scripts/dev/local-account-time-browser.mjs`。要跑双设备重叠验证，先用 `node scripts/dev/local-first-day.mjs timecheck-abcdef 5` 创建新账号（后缀换成 6…12 个十六进制字符），再运行 `node scripts/dev/local-account-time.mjs timecheck-abcdef`。重启后加 `--read-only` 再核对。服务只接受来自当前用户有效练习的交互信号，按服务器响应计时。同一秒只记一次，后台、失焦、暂停、断线不计。两次信号相隔超过 15 秒或 60 秒没有交互即停止连续计时。
8. 听写、写作和限时卷用 `node apps/learner-web/tests/local-skills-browser.mjs --account-only`。本地成绩与学习主线分开，练习过程中的原始录音不能上传。
9. 分钟预算需要 learning V25。体验模式自动启用，普通账号不需要模拟时钟。要复现旧五分钟槽位，在单独终端设置 `$env:LEARNING_LOCAL_MINUTE_BUDGET_ENABLED='false'` 再启动。双组回放要分别生成两套全新账号，第一组沿用第 5 步，第二组将 `LEARNING_EXTENDED_CLOCK_ENABLED=true` 和 `LEARNING_EXTENDED_CLOCK_DIRECTORY` 指向第 6 步的结果。用 `node scripts/dev/local-curriculum-browser.mjs <编号> 1 --place --minute-budget --parallel-fixtures` 从真实定级开始，后续去掉 `--place`。两组目录不能重复。看到 429 时保留账号和断点，等待限流窗口后续跑。
10. `node scripts/dev/local-account-time-browser.mjs --offline` 测试 Web 和 H5 在断线后关闭页面、重新打开同一练习并主动继续。仅本机开发页以不含身份、明文练习引用或答案的记录暂存未确认计时信号。按原键重发，已接收的回执保持不变，补到的信号不计离线时长。再次使用时清理超过一天的记录。浏览器禁用持久存储时回退到本次页面内重试。已结算练习不补记。

#### 分级增量复验

仅限已有合成课程、题库和独立答卷的本机受控库。用 `node scripts/content/check-reviewed-intake.mjs --counts` 查看分来源计数，不带参数运行同名脚本可核对已锁定版本和每条入库内容。正式版权与人工审校不通过此流程办理。

1. 用 `node scripts/content/reviewed-intake.mjs --verify workbook a1-01` 核实原稿，再用 `node scripts/dev/local-course-release.mjs --trial-workbooks a1-01` 建立独立试学副本。批号可用逗号拼接，每次最多十包。按 A1 01…06、A2 01…10、B1 01…14、B2 01…14、C1 01…06、C2 01…05 串行处理。操作结束核对四个临时身份撤权。不要并行使用同一教研账号。用 `node scripts/content/local-course-explanations.mjs --verify-workbook a1-01` 验证填空、直接选择、阅读和跨身份拒绝。
2. 新长测按上文分别准备两组分钟账号。首日命令加 `--place --minute-budget --with-workbooks`，后续去掉 `--place`。用 `node scripts/dev/local-curriculum-audit.mjs <编号> --monthly --with-workbooks` 查库。该组固定第一次读到的实际发布版本，不能将原有长测换成新题源。全量安装后用 `node scripts/dev/local-catalog-pages.mjs --verify` 及 `node scripts/dev/local-scenario-matrix.mjs --minute-budget --with-workbooks` 联合核对。原 90 课场景仍用不带扩展参数的矩阵。
3. 定级候选用 `node scripts/dev/local-placement-pool-drafts.mjs --preflight`，确认四份独立草稿的摘要再执行同脚本 `--save-drafts --expect <signature>`，最后 `--verify`。用 `node scripts/dev/local-placement-browser.mjs --pool-readonly` 检查四版首尾项、JSON 导出和三宽度布局。不会发布题集。文字脚本只验证读稿，不能据此确认听力成绩或水平校准。
4. `node scripts/dev/local-workbook-exchange.mjs --verify` 在后台自动化检验工作簿导入，另建两条独立合成草稿，未经确认的错误输入不入库。只用已准备好本地 Excel 转换环境的体验模式。

5. `node scripts/dev/local-course-release.mjs --verify-publications` 审核完整受控安装，逐题比较当前发布指针、授权、选项、判分规则与双语段落，确认四个临时身份均已撤权。若发布进程非正常退出且提示遗留角色，先确认原进程已停止，执行同脚本 `--recover-actors`。该命令只处理私有恢复记录上的四个专用账号，既有权限摘要、账号或授予前缀不相符时拒绝操作。不要借此移除另行授予的大纲权限。
6. 普通大纲用 `node apps/admin-web/tests/local-outline-browser.mjs --readback <版本>` 只读复验。本机校订版用 `node apps/admin-web/tests/local-outline-browser.mjs --read-families 7 <首次验收的摘要>`，按实际活动版本替换数字和摘要。用 `node scripts/content/local-course-explanations.mjs --verify-gaps` 复核双空填入与题干引用。

在后台编排页导出原 90 课大纲，用 `node scripts/content/outline-word-families.mjs local-outline.json supplemented.json` 生成新文件。只补空的词形、词族和辨析，拒绝覆盖已有文件。词头不符时核查原课，不要改版本标识。由作者在同一大纲页面导入、检查和保存，之后按原权限流转。`node apps/admin-web/tests/local-outline-browser.mjs --supplement 3` 是受控 v3 副本的一次性联调工具，要求四个大纲身份就绪、最新副本摘要与当前发布一致。它会在本机写入新版本、验证恢复再回退。已补齐的环境应只读复验，完成后撤销四份临时授权。

首批 v5 副本可用 `node scripts/content/outline-word-families.mjs --revise local-outline.json corrected.json` 精确校订九条旧文，非原文会拒绝。在测试环境执行一次性校订用 `node apps/admin-web/tests/local-outline-browser.mjs --revise 5`，前提与角色清理同上。全新导入已包含校订，不重复执行。

#### 独立复测与更正

仅限本机新建的合成身份。每项实验使用不同目录，不在系统环境变量中保存试验配置，不将测试时钟用于普通用户。

- 验证同一题再次答错时，单独运行 `node scripts/dev/local-curriculum-fixtures.mjs --prepare-repair`。以 `LEARNING_REPAIR_CLOCK_ENABLED=true`、`LEARNING_REPAIR_CLOCK_DIRECTORY` 为该新目录的绝对路径、`LEARNING_LOCAL_REPAIR_DELAY_ENABLED=true` 启动体验栈。本组不设提醒传输开关或消息主题。运行 `node scripts/dev/local-review-reopen.mjs <编号> --verify`；用相同开关和目录重启后执行同脚本 `--readback`。仅在排程实际给出同一原题时检查重开，未到期不补造作答。

- 专项用 `node scripts/dev/local-skill-repair-fixtures.mjs --prepare` 创建。按返回编号执行同脚本 `--ready <编号>`、`--primary <编号>`，设置 `ASSESSMENT_LOCAL_SKILL_REPAIR_CLOCK_ENABLED=true` 和 `ASSESSMENT_LOCAL_SKILL_REPAIR_CLOCK_DIRECTORY` 为本轮输出的绝对目录，启动体验栈。依次执行 `node scripts/dev/local-skill-repair.mjs <编号> <偏移>`，偏移为 0、1、2、7、8、9。核对已完成的断点可追加 `--read-boundary`。只改变专项实验的复测时间，真实考试计时和 IAM 时间不变。
- 复测提醒使用 `node scripts/dev/local-curriculum-fixtures.mjs --prepare-repair`，再用新编号执行 `node scripts/dev/local-review-topics.mjs <编号>`。参考[专用账号联调](../../services/notification-service/README.md#专用合成账号联调)配置独立主题。设置 `LEARNING_REPAIR_CLOCK_ENABLED=true`、`LEARNING_REPAIR_CLOCK_DIRECTORY` 为该目录、`LEARNING_LOCAL_REPAIR_DELAY_ENABLED=true`、`LOCAL_REVIEW_REMINDERS_ENABLED=true`、`LOCAL_REVIEW_DELIVERY_ENABLED=true`、`VITE_LOCAL_REVIEW_REMINDERS=1`，启动体验栈。先用 `node scripts/dev/local-review-lifecycle.mjs <编号> --verify` 检查持续同意下的发布及消除，再用 `node scripts/dev/local-archive-correction.mjs <编号> --verify` 验证封存与迟到更正。完成后用 `--readback` 代替 `--verify` 只读复查，不复用其他实验的消息或主体。

- 分享到期只用单独的测试账号。运行 `node scripts/dev/local-share-expiry-fixtures.mjs --prepare`，再用同脚本 `--ready <编号>`。单次启动设置 `LEARNING_LOCAL_SHARE_EXPIRY_ENABLED=true`、`LEARNING_LOCAL_SHARE_EXPIRY_DIRECTORY` 为输出的私有绝对目录。用 `node scripts/dev/local-share-expiry.mjs <编号> --verify` 核实微秒边界，关闭上述两项、重启后再用同脚本 `--after-restart` 检查并撤销剩余测试分享。切勿设置全机环境或改机器时间。

#### 首日及排程复验

使用 `node scripts/dev/local-placement-goals.mjs --preflight` 读取本地活动题集和历史状态。仅当活动版本确为原有的 30 道本机合成题且长测已结束时，用同脚本 `--activate <预检摘要>` 新增目标分层副本。未授权课程和正式题库不在操作范围。用 `--verify` 核对当前副本，随后 `node scripts/dev/local-placement-goal-draw.mjs --create` 为四个独立目标写入相同 A2 测试档。用返回的编号执行同脚本 `--read <编号>`。正常页面的初始目标级别由引导选项决定，不依赖这个实验。

独立 AI 实验的语法材料由 `node scripts/dev/local-teaching-topics.mjs --verify` 按公开的原 90 课核对。读取当前标题、等级和版本，检查未包含隐藏题目、答案规则及讲解，不要求学员或后台身份。

在本机体验栈使用 `node scripts/dev/local-onboarding-web.mjs --verify` 和 `node scripts/dev/local-onboarding-mobile.mjs --verify`。每次使用新合成账号，通过页面注册、退出、重新登录、确认年龄、打开并签署三项本机说明、选择目标、定级、取计划并刷新。Web 的 `--cycle` 还会故意答错首题，验证不同变式与次日复测。两端使用独立身份，不会修改现有学员计划。

已安装 271 份本机授权副本且 learning-service 已编译时，`node scripts/dev/local-budget-replay.mjs` 从数据库核对版本和顺序，只取编排信息给本机 Java 学习算法。每个时长档分别模拟无错答、每 11 次和每 5 次的周期错误序列，输出 90 天复习量、最早未安排项已顺延天数和各技能新增量。此命令不登录、不开题、不写库。真实跨日验收另用上文的专用浏览器组。

并发读回只允许前文的四个 A2 比较账号。运行 `node scripts/dev/local-study-read-load.mjs <四目标组编号>`，在无人使用这些测试身份时核对今日任务、日报和重复读取的一致性。该脚本使用新会话，退出时结束本次会话，无法对外部地址施压。

### 本机受控入口

限回环地址、开发构建、`--experience` 或 `--with-ai` 配置。使用各自的合成身份登录，先确认成人资格及学习同意。后台审核、学习和客服分用不同浏览器配置文件。凭据按别名保存在本机 `.runtime/local-accounts/`，不要把内容贴到日志、截图或仓库中。

| 操作 | Web 或后台 | 移动 H5 |
|---|---|---|
| 邮箱确认 | [Web 隐私设置](http://127.0.0.1:18180/settings/privacy?localMailbox=1) | [H5 设置](http://127.0.0.1:18183/#/pages/settings/settings?localMailbox=1) |
| 听说写与限时短卷 | [Web 练习室](http://127.0.0.1:18180/listening?localPractice=1) | [H5 练习室](http://127.0.0.1:18183/#/pages/not-open/not-open?feature=listening&localPractice=1) |
| 独立教学实验 | [英语练习室](http://127.0.0.1:18180/writing?localAi=1)、[教研草稿](http://127.0.0.1:18181/dashboard?localAi=1) | 仅独立本机 Web 实验 |
| 专项进度和变式状态 | [学习报告](http://127.0.0.1:18180/b2/report?localPractice=1) | [日报](http://127.0.0.1:18183/#/pages/b10-report/b10-report?view=daily&localPractice=1) |
| 课程编排和书架 | [管理编排](http://127.0.0.1:18181/dashboard?localOutline=1)、[学员书架](http://127.0.0.1:18180/courses?localOutline=1) | [学员书架](http://127.0.0.1:18183/#/pages/learn/learn?localOutline=1) |
| 练习游戏与成长 | [Web](http://127.0.0.1:18180/world?localGames=1) | [H5](http://127.0.0.1:18183/#/pages/not-open/not-open?feature=games&localGames=1) |
| 自习室 | [Web](http://127.0.0.1:18180/world?localRoom=1) | [H5](http://127.0.0.1:18183/#/pages/not-open/not-open?feature=rooms&localRoom=1) |
| 会员沙盒 | [Web](http://127.0.0.1:18180/commerce?localCommerce=1)、[模拟对账](http://127.0.0.1:18181/commerce?localCommerce=1) | [H5](http://127.0.0.1:18183/#/pages/not-open/not-open?feature=membership&localCommerce=1) |
| 运营 | [学习指标](http://127.0.0.1:18181/dashboard?localMetrics=1)、[审批恢复](http://127.0.0.1:18181/dashboard?localOperations=1) | 仅后台 |
| 客服回复 | [消息](http://127.0.0.1:18180/messages) | [设置](http://127.0.0.1:18183/#/pages/settings/settings) |

使用上表入口时注意以下范围。

- 书架可在原 90 课和 181 本扩展练习册之间切换。目录读取使用已发布课序版本和内容版本。练习册每次提交一题，错题进入本人订正，主线计划和时长不因额外练习增加。当前标签页仅保留继续读取所需的引用。讲解读取失败后可单独重试，移除本页续读引用不删除报告。
- 练习室选择账号训练后，可在跟读或影子跟读中完整回放再保存自评。两端读取最近 20 条自评，专项报告单列累计次数。录音在内存中，离开或换句清除，设备权限或英语语音缺失时按提示处理。自评没有成绩、时长或奖励。
- 游戏页的日任务、周进度和成就从有效的游戏奖励计算，按北京时间切日。每周目标为三个活跃日。撤销后重新统计，重新进入另一端可核对。主线奖励仍按下方单主体流程隔离。
- 消息或设置中的客服提醒仅在本机受控配置下读取本人文本工单。进入会话后对已加载的内容主动确认已读。若出现更新的回复，先刷新消息正文，输入草稿保留。这里没有启用邮件、系统推送或后台代读。
- 真实学习建议需要专项里有可用的本人记录。在独立实验中选择预算、查看汇总并确认，再由开发代理重新读取本人数据。教研出题只允许经编辑者预检、确认后创建独立待审稿，重复确认同一份稿件不新增版本，常规教学界面不能读到该草稿。

#### 开发复核

启动前先确认已有业务库的历史。Windows 启动器在启动 Java 前对外部迁移逐个核对版本和校验值，IAM 由自身管理。如果提示缺少新迁移，先备份和关停应用，按[本机集成试学](#本机集成试学)使用 `--migrations-only`。同一命令去掉 `--apply` 可只读列出待应用版本和校验差异。校验值不一致时保留数据库和脚本现场，禁止改旧脚本或重置历史。

| 功能 | 入口与复验方式 |
|---|---|
| 对照原任务 | `node scripts/dev/local-acceptance-inventory.mjs --summary` 对照状态和计划。用 `--json` 获取每条卡号、验收条件和两个来源行号。结果只证明清单一致 |
| 认证关联 | 在本机专用环境执行 `node scripts/dev/local-auth-lifecycle.mjs --verify` 和 `node scripts/dev/local-auth-browser.mjs --verify`。后者按设备分组等待实际限流窗口。日志只用受控 requestId、traceId、阶段和耗时，不复制用户信息或认证头 |
| 词典 | 登录完成定级的合成学员后，打开 [Web](http://127.0.0.1:18180/vocabulary?localLexicon=1) 或 [H5](http://127.0.0.1:18183/#/pages/b2-vocabulary/b2-vocabulary?localLexicon=1)。`node apps/learner-web/tests/local-lexicon-browser.mjs --verify` 另建合成账号，`--readback <别名>` 复查，本机已启用合成音频时也可用 `--audio <别名>` 检查实际播放 |
| 词库版本 | 已发布时只需 `node scripts/dev/local-lexicon-release.mjs --verify`。首次发布需独立核对候选摘要，使用 `--preflight`、`--publish`，受控撤回为 `--withdraw`。操作只允许已登记的专用合成发布者，和课序、题库、阅读绑定命令串行，保留原 DRAFT 不变 |
| 阅读 | [Web](http://127.0.0.1:18180/reading) 和 [H5](http://127.0.0.1:18183/#/pages/b11-reading/b11-reading)。已绑定时使用 `node scripts/dev/local-reading-bindings.mjs --readback`，只复核原文和题目。初次绑定需逐项确认源版本、合法发布角色与只读材料摘要，用同脚本的 `--inspect`、`--bind-first`、`--bind`，不得替换为其他主体或直接写业务表 |
| 复习 | `node scripts/dev/local-budget-replay.mjs --pressure` 为算法验证。普通 SRS 提醒为独立选项，在专用名单下另设 `LOCAL_REVIEW_SRS_ENABLED=true`。先启用指定主体的站内提醒并单独同意，进入今日页后在线自动检测。历史授权不自动扩大，勿将模拟日界用于普通启动 |
| 本地语音 | 仅本机合成音频。以 `node scripts/dev/local-skill-audio.mjs --check 8e55d47b290a` 核对本机试验目录和清单。受管体验从受保护的 `.runtime/windows-local/skill-audio.json` 读取 `id` 和 `digest`，只接受固定格式和经核验的本机素材。内容授权按请求实时核对。无材料时使用设备上已有英语合成音或文字降级。用户录音不可作为素材 |

在仓库根目录运行 `pnpm lint` 检查四端及共享源码。用 `node scripts/dev/isolated-mysql-suites.mjs --isolated all` 在 Docker 临时环境运行带开关的数据库测试，要求本机已有 Maven、MySQL 和清单中的 Kafka 镜像，且 Maven 缓存已齐。游戏集成测试在断开外网的临时命名空间内使用同一回环地址，核对独立集群身份后才开始发送。不改业务进程的主题、偏移或数据库。用 `--summary` 加按次输出的编号核对测试类、失败、跳过与源文件摘要。

两端新增链路可分别用 `node apps/learner-web/tests/local-workbook-browser.mjs --verify` 和 `node apps/learner-web/tests/local-speaking-browser.mjs --verify` 创建独立合成数据。工单、成长和口语脚本支持 `--readback <本次别名>`，练习册脚本接受两个读回别名。私有记录只存放在本机运行目录。生产构建不启用这些实验入口。

合成夹具工具 `node scripts/dev/local-commerce-actors.mjs` 每次接受一个参数。限定在已确认的本机专用库使用。默认不随关服撤销，请完成验证后用对应命令撤销并重新登录核查。

| 准备及撤销 | 用途和别名 |
|---|---|
| `--prepare-outline` / `--revoke-outline` | 编排作者、初审、终审、发布依次为 lab-course-author、lab-course-first、lab-course-final、lab-course-publisher。不要与课程生命周期测试同时授权 |
| `--prepare` / `--revoke` | 会员及工单用 shop-lab、shop-lab-b、shop-staff，模拟支付不接渠道 |
| `--prepare-ops` / `--revoke-ops` | 学习指标用 ops-lab |
| `--prepare-recovery` / `--revoke-recovery` | 申请、审批、执行依次为 ops-maker、ops-reviewer、ops-runner |
| `--prepare-learner` / `--revoke-learner` | [学员工作台](http://127.0.0.1:18181/learners) 用 learner-desk-lab，限目标与偏好编辑、学习记录与测评只读，不授予平台管理或 SRS 重置权限 |

验证工作台时，用 `trail-` 加十位随机十六进制字符命名全新合成账号，依次执行 `node scripts/dev/local-first-day.mjs <别名> 5`、`node scripts/dev/local-today.mjs <别名>`。准备 learner-desk-lab 后，运行 `node scripts/dev/local-learner-desk.mjs --exercise <别名>`，会将这个新账号的主题改为深色、目标改为 15 分钟。再用 `node scripts/dev/local-learner-replan.mjs --confirm <别名>` 让该合成学员确认重排。复验用 `--read`。工作台历史记录检查用 `node scripts/dev/local-learner-desk.mjs --history <别名>`，撤销测试权限后用 `--revoked` 验证。不要对既有学员运行测试。

邮件确认使用[专用 Mailpit 查看器](http://127.0.0.1:18026)，仅查本次合成收件人。查看器无转发，不要把页面、验证码、链接或原邮件导出。演练命令 `node scripts/dev/local-mailbox-browser.mjs --verify` 会创建全新合成身份，跨两个限流窗口核对状态。

### 单一合成账号的学习奖励

学习库需 V26，消费端使用 gamification 原有 JDBC 账本。只为一次新建的合成账号向新建的本机主题发消息，未启用时不产生本实验事件。不运行全组补发，不修改公用主题消费位置。先在正常体验栈执行 `node scripts/dev/local-practice-rewards.mjs --prepare`，记下返回的 16 位编号。停止应用后，在新的 PowerShell 终端用实际编号替换首行占位。

```powershell
$id = '<本次演练编号>'
if ($id -notmatch '^[0-9a-f]{16}$') { throw '核对演练编号' }
$scope = Get-Content -LiteralPath ".runtime/windows-local/completion-$id.json" -Raw | ConvertFrom-Json
if ($scope.key -ne $id -or $scope.owner -notmatch '^[0-9a-f]{64}$') { throw '核对限定主体' }
$env:LEARNING_LOCAL_REWARDS_ENABLED='true'
$env:LEARNING_LOCAL_REWARDS_RUN=$id
$env:LEARNING_LOCAL_REWARDS_OWNER=$scope.owner
$env:GAMIFICATION_LOCAL_COMPLETION_OWNER=$scope.owner
$env:GAMIFICATION_EVENT_CONSUMER_ENABLED='true'
$env:GAMIFICATION_EVENT_CONSUMER_TOPIC="local.phrasestar.completion.$id"
$env:GAMIFICATION_EVENT_CONSUMER_GROUP_ID="$($env:GAMIFICATION_EVENT_CONSUMER_TOPIC).consumer"
$env:GAMIFICATION_EVENT_CONSUMER_DLQ_TOPIC="$($env:GAMIFICATION_EVENT_CONSUMER_TOPIC).dlq"
$env:GAMIFICATION_KAFKA_BOOTSTRAP_SERVERS='127.0.0.1:19092'
pnpm local:windows start --experience
node scripts/dev/local-practice-rewards.mjs --complete $id
node scripts/dev/local-practice-rewards-browser.mjs $id
node scripts/dev/local-practice-rewards.mjs --replay $id
```

重启后用 `--check` 取代 `--complete` 可只读核对前一次入账。重放只从本次专用已发布记录读取一条原始事件，检查同组消费位置及同一用户的积分、金币和奖励记录，不接受自定义消息。退出本次实验应先停止应用，再用没有上述环境变量的终端启动普通体验栈。

### 独立 Phase 2 与统一命令

先按[独立编排说明](../../services/ai-orchestrator/README.md)准备 Python 环境、受控本机模型及 learner、learner45、editor 三个已授权的合成账号。启动前关闭独立实验进程，不能重复加载。首次设好模型路径后执行 `pnpm local:windows ai configure`。从全停状态运行以下命令，启用后只在浏览器使用合成材料。结果不作为正式评分或自动发布。

| 操作 | Windows 命令 |
|---|---|
| 启动体验栈与独立实验 | `pnpm local:windows start --with-ai` |
| 查就绪状态及模型进程 | `pnpm local:windows status --with-ai` |
| 分别备份业务库和实验库，记录两个编号 | `pnpm local:windows backup --with-ai` |
| 在隔离库恢复核验，不覆盖工作库 | `pnpm local:windows verify-restore <业务库编号> <实验库编号>` |
| 有序停止实验和受管栈 | `pnpm local:windows stop --with-ai` |

配置和冷启动时会完整读取并校验本地模型，33.6 GiB 文件在慢盘上可能需要数分钟。启动器只为 `ai configure` 与 `ai start`（包括 `start --with-ai` 的模型步骤）预留最多 25 分钟，模型健康检查与单次生成时限不变。Web 进程先启动，等模型成功返回、受管会话及全栈复查通过后才显示 `Ready.`。请以命令正常退出为准，避免在高磁盘负载期间抢先注册或定级。使用 `pnpm local:windows ai status` 检查已运行的实验，不要并行另开推理进程。

只在无人使用模型且没有其他实验回答时，运行 `node scripts/dev/local-ai-browser.mjs --course --restart-worker`。它会实际停启本机模型，保留四端和 Java 服务，核对唯一测试回答与两份来源，再按请求标识删除本次测试内容。若中途退出，先确认服务状态；已经有一份同名测试记录时，用 `--course --resume` 从现有记录核对，不再生成。没有唯一匹配记录时不要清空会话。

单独管理模型用 `pnpm local:windows ai start`、`ai status`、`ai stop`。开发代理按当前本机身份摘要分配槽位，凭据仅存忽略目录。使用[文字练习实验](http://127.0.0.1:18180/writing?localAi=1)和[教研实验](http://127.0.0.1:18181/dashboard?localAi=1)。普通受管启动不会启动模型或预占其端口。

### 使用合成账号复验

先用 `pnpm local:first-day learner45 45` 准备样本。命令在本地真实库留下合成练习记录。下列步骤相互独立，执行前确认当前会话没有其他人使用相同账号。

| 命令 | 验证范围 |
|---|---|
| `node scripts/dev/local-today.mjs learner45 --share` | 做当前可行动的今日任务，重放完成回执，读取日报和周报；可选签发匿名本机分享，验完撤销 |
| `node scripts/dev/local-session-check.mjs` | 专用合成账号，首次注册幂等、仅移除本次新建的两个设备、同意撤回后拒绝访问再重新确认。触发 429 时等完整限流窗口再复跑 |
| `node scripts/dev/local-reading-check.mjs` | 合成编辑账号核对独立测试阅读草稿、无效段落、版本校验、保留原题、同键重放与脱敏读回。只创建固定测试稿，不提交审核 |
| `node scripts/dev/local-mistakes.mjs learner45` | 生成一条词汇和一条语法错题，核对变式；另用 `node scripts/dev/local-mistakes.mjs repair --complete` 做补救和重放 |
| `node scripts/dev/local-browser-check.mjs --login --admin` | 本机 Edge 四端矩阵与三端合成登录，依赖上述 learner45 错题和 editor，证据在 `.runtime/local-browser/` |
| `node scripts/dev/local-course-replay.mjs` | 以合成对错和时钟运行课程候选、预算分配和真实 SM-2 规则，既有库零写入 |
| `node scripts/content/course-trial.mjs --alias trial-101 --level A1 --minutes 15 --date 2026-12-01` | 交互试学。输入 /plan、/read、/word office、/save office、/errors、/repair、/next、/quit。加 `--rehearse 14` 在独立记录中模拟 14 天，不改系统时间 |
| `node scripts/content/play-local-games.mjs` | 本地四款练习，训练记录与正式经验值隔离 |
| `node scripts/dev/local-support.mjs` | 文字工单与合成附件、回复通知隔离测试 |
| `node scripts/dev/local-support-journey.mjs` | 使用专用提问与旁观合成账号及已有 editor 发送本地文字工单、重复回复、核验权限、解决与关闭，运行会保留工单 |
| `node scripts/dev/local-privacy.mjs` | 专用合成账号在本机请求导出，文件只在内存检查，复用下载链接应被拒绝 |
| `node scripts/dev/local-cooling-off.mjs` | 仅使用专用合成账号申请注销并立即撤销，检查冷静期拒绝学习，禁止用于真实账号。若中断，重跑该命令处理未撤销申请 |
| `node scripts/dev/local-commerce.mjs` | 模拟收款、退款和激活码，不接正式渠道 |
| `node scripts/dev/local-commerce-recovery.mjs` | 临时隔离 Kafka 失败、审批、重放、去重及补偿演练 |
| `node scripts/dev/local-readiness-load.mjs` | 已启动环境的有界只读请求；请避开其他联调时段 |

本地听说写与专项测验需要在前端启动前设置上述显式开关。生成合成音频包用 `powershell.exe -NoProfile -NonInteractive -File apps/learner-web/dev/prepare-practice-audio.ps1`。登录具备资格的合成账号，访问 [Web 练习室](http://127.0.0.1:18180/listening?localPractice=1) 或 [H5 练习室](http://127.0.0.1:18183/#/pages/not-open/not-open?feature=listening&localPractice=1)，选择 `.runtime/local-practice/local-listening.json`。课程成绩只在本机演练，默认页面保持关闭。

练习室可以开始和暂停本次学习，结束后主动下载匿名计时文件。不要把不同人的记录导入同一演练目录。`node scripts/dev/local-study-time.mjs import <Web文件> <H5文件>` 合并重复与重叠信号，`node scripts/dev/local-study-time.mjs show` 查看当天及当周结果。按[时长演练指南](../../services/analytics-service/README.md)对已结束的日期封存和追加更正。此处不写账号时长或任务进度。

独立 AI 合成评测按 [ai-orchestrator 说明](../../services/ai-orchestrator/README.md) 运行。可选教研盲审仅用于已有本机模型，设置进程环境 `LOCAL_REVIEW_ORIGIN` 为该运行器的回环地址、`LOCAL_REVIEW_MODEL` 为其实际模型名，再运行 `node scripts/dev/local-question-review.mjs 10`。只发送本仓库原创语法题干和选项。逐组核查分歧，不将回复写入题库。该脚本不启动推理服务，不使用线上密钥。

已有 llama.cpp 可用 `LOCAL_REVIEW_CLI` 和 `LOCAL_REVIEW_GGUF` 指定本地绝对路径，执行 `node scripts/dev/local-grammar-blind.mjs 31 90` 离线抽检第 31 至 90 个来源单元。参数按文件输入顺序，与分级学习顺序独立。命令以文本单轮模式加载模型，使用 CPU 专家层及 GPU 非专家层，需先核对本机可用资源与运行器选项。回答数量不匹配会记为未测并返回非零。

### 手动步骤

1. 检查 `.env.example`。可复制为不提交的 `.env`，所有数据与凭证仅用于本地合成测试。Compose 会加载根目录 `.env`，Node/Maven 脚本不会自动加载；自定义变量须在终端导出。默认 Phase 1 不启动 AI、K12 或商业支付回调。
2. 在整个栈尚未启动时执行 `pnpm ports:check`。端口冲突先停止并报告占用进程，不增号、不换端口；已运行的依赖会被正常报告 BUSY。只重启单项时用 `pnpm ports:check -- --service <注册键>`。
3. 启动基础设施并等待健康：

```sh
pnpm infra:check
pnpm infra:up
docker compose -f infra/docker/docker-compose.dev.yml up -d --wait --wait-timeout 180 mysql redis minio kafka
node scripts/check-local-infra.mjs --require-healthy
# 等待/复核私有桶初始化，命令可重复运行。
docker compose -f infra/docker/docker-compose.dev.yml run --rm --no-deps minio-init
```

首次会从固定官方提交构建 MinIO 和 mc；Go 编译器在容器中，不要求本机安装 Go。下载必须通过 SHA-256 校验，基础镜像固定 digest，来源及维护约束见 [ADR-0029](../10-decisions/0029-local-object-storage-source-build.md)。Redis 的一次性初始化只在 ACL 文件不存在时创建文件，保留已有 ACL；随后必须配置服务隔离 ACL。

4. **在所有服务写入进程关闭时**准备 owner schema、Redis ACL 与 Kafka topics：

```sh
pnpm b28:owner-schemas
pnpm db:prepare:iam
pnpm redis:acl
pnpm p1r:kafka:topics -- --apply
```

`b28:owner-schemas` 是现有本地管理脚本，会重新配置 owner 用户/权限并应用声明的迁移；不要在运行中的栈上执行。它不是生产迁移流程。新 `db:prepare:iam` 只建立 IAM schema、账号及 schema 内迁移权限，不重置已有密码、不预执行迁移、不 repair、不删除数据。不要用历史 `b29:iam-schema` 作为新数据库的完整迁移入口；IAM 由 Flyway 在启动时维护完整迁移历史。

5. 构建服务。后端运行中不要覆盖其正在加载的 JAR，先停服务再构建：

```sh
pnpm services:build -- --all
```

6. 需要学习端直达 IAM TLS 时，Windows 使用上述受管启动。其他系统在忽略目录准备回环证书，不进 Git，也不写入 macOS 钥匙串。步骤见 [r3 本地 HTTPS](../../scripts/redesign/r3-local-https/README.md)。

```sh
node scripts/redesign/r3-local-https/prepare-iam-tls.mjs
```

有这份材料时，下一步的 `pnpm services:run` 让 IAM 监听 `https://127.0.0.1:18087`，令牌签发者仍是 `http://127.0.0.1:18087`，JWKS 走 HTTPS。没有材料时 IAM 保持 HTTP。Node 进程要在启动前设置 `NODE_EXTRA_CA_CERTS` 指向 `test-ca.pem`。浏览器只放行 `public.json` 里的 SPKI，不用全局忽略证书。

7. 启动服务。全新的 IAM 数据库首次迁移，以及尚未执行 V13 的旧库，需要先关闭写入口、确认所有旧 IAM writer 和在途请求已排空，再显式确认：

```sh
IAM_IDEMPOTENCY_V13_WRITERS_DRAINED=true pnpm services:run -- --all --timeout-ms 120000
```

Windows PowerShell 使用 `$env:IAM_IDEMPOTENCY_V13_WRITERS_DRAINED='true'` 后启动。V13 成功记录后，正常启动无需该变量：

```sh
pnpm services:run -- --all --timeout-ms 120000
```

`--all` 默认运行 15 个 v2 服务，含 workflow/audit。Core API 为 v1 兼容边界，仅在显式 `--include-legacy` 或 `--service core-api` 时启动；使用它须另起 RabbitMQ，不能据兼容进程声称 v2 功能完成。IAM 迁移失败时保留数据库，检查失败版本与 schema；禁止自动清库、baseline 或未经核对的 repair。V5 删除旧 provider 表需要 IAM schema 内 DROP 权限，新准备脚本已包含此权限。

8. 分别打开四个终端启动前端：

```sh
pnpm --filter @englishflow/learner-web dev
pnpm --filter @englishflow/admin-web dev
pnpm --filter @englishflow/official-site dev
pnpm --filter @englishflow/mobile dev:h5
```

Web 学习端 `http://127.0.0.1:18180/login`，后台 `http://127.0.0.1:18181/login`，官网 `http://127.0.0.1:18182`，移动 H5 `http://127.0.0.1:18183`。固定端口 runner 同时设置 HOST/NITRO_HOST/NUXT_HOST，避免 Nuxt 再开 IPv6 通配监听。端口唯一事实源仍为 `config/local-ports.json`。

## 开发与测试门禁

```sh
pnpm local:smoke                 # 15 服务、四前端、JWKS、基础设施运行可达性
pnpm test                       # 共享包单元测试；Node 20 使用测试专用 TS loader
pnpm typecheck
pnpm build
pnpm --filter @englishflow/mobile build:h5
pnpm --filter @englishflow/mobile build:app
mvn -B -ntp -f pom.xml test
pnpm contracts:merge:check
pnpm contracts:generate:check
pnpm contracts:validate
pnpm test:p1r
pnpm dod:check
```

`local:smoke` 是运行就绪烟测，不覆盖学习闭环、权限正向、媒体业务、原生 secure storage 或业务 UAT。P1R、契约兼容、Evidence 等仍是独立强制门禁。`pnpm test` 此次只跑 i18n 和 mobile，另用 `node scripts/dev/run-node-tests.mjs apps/<应用>/tests` 分别验证四端。不得用版本放宽、跳过测试、重写冻结 hash 或自比较基线掩盖失败。修改共享包导出后，如 Vite 仍引用旧优化产物，停止对应前端、清除该 app 的 `node_modules/.vite` 生成缓存并重启；不要改业务存储。契约生成漂移应从契约源运行 `pnpm contracts:generate`，然后复核类型和构建。

## 认证与数据边界

外部客户端统一经 `http://127.0.0.1:18070/api/v1`。IAM 是唯一 Token 签发方，Gateway 和各 owner 独立验证 JWT/PEP，401/403 不转成空列表。未完成成人 Gate 和必要同意的合成注册账号仍会被拒绝学习访问，不能为了烟测直接授权。

Web Access Token 只在内存，Refresh Token 使用 HttpOnly/Secure/SameSite Cookie（本地 HTTP profile 的明确例外不是生产配置）；原生端只允许 Keychain/Keystore，无普通 storage fallback。官网不保存业务 Token。生产私钥只能由 KMS/secret manager 注入；本地 IAM 可用进程内临时 RSA，重启会换 key。

日志和证据只记录脱敏状态、requestId/traceId、JWKS kid 与数据库摘要，不提交密码、Token、Cookie、重置凭证、私钥、真实用户信息或原始音频。
