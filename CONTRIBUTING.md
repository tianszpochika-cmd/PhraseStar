# 贡献指南

先读 [AGENTS](AGENTS.md)，再从[项目状态](docs/STATUS.md)领取任务。

1. 从需求或用户流程开始，不直接堆界面。
2. 每个变更保持小而可回滚。
3. 提交前运行类型检查和相关测试，文档改动运行 `node scripts/check-dod.mjs --json` 和 `pnpm docs:audit`。
4. 不提交密钥、生产数据，以及未经授权的音频或教材内容。
5. 实现者提交到“待验收”，由独立评审核验证据后才标记完成。
6. 在 `CHANGELOG.md` 顶部加一条，写明改了什么、怎么验证、兼容或迁移提示、如何回滚，以及没做的部分。

文档放在哪里见[文档写在哪里](docs/README.md#文档写在哪里)，命名见[文档治理](docs/00-vision/document-governance.md#6-文档文件命名规范)。
