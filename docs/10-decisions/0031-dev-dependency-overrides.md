# ADR-0031　官网构建依赖的定向版本约束

2026-12-12 采用。适用于当前官网构建和依赖追踪链路。

## 原因与选择

[dev 首轮 CI](https://github.com/tianszpochika-cmd/PhraseStar/actions/runs/48949531478/job/150553738506) 和本机的 `pnpm audit --json` 均报告 26 条高危或严重告警。保持 Node 20.19.5、pnpm 10.19.0 和现有审计阈值。版本由 `pnpm-workspace.yaml` 和 `pnpm-lock.yaml` 管理。

| 范围 | 原版本 | 新版本 | 理由 |
| --- | --- | --- | --- |
| cross-spawn | 7.0.6 | 7.1.2 | 覆盖 execa 和 foreground-child，保留原主版本 |
| @nuxt/devtools 引入的 ws | 8.22.1 | 8.23.2 | 限定父依赖，保留原主版本 |
| @mapbox/node-pre-gyp 引入的 tar | 7.5.22 | 8.1.7 | 审计仍覆盖 7.5.24。仅约束当前依赖图中这一条边 |

## 兼容范围

`tar@8.1.7` 的上游支持范围为 Node 22 及以上，超出项目固定的 Node 20。此处的临时覆盖限于 Nuxt 3.21.11、Nitro 2.13.4、@vercel/nft 1.11.0 和 @mapbox/node-pre-gyp 2.0.3 的文件追踪。已在 Node 20.19.5 下核对预编译模块路径查找与文件追踪，两条调用都没有加载 tar。该验证不覆盖 node-pre-gyp 的二进制下载、打包、解压和上传命令。

如需上述命令、启用严格引擎校验或新增依赖路径，先重新评估 Node 基线与上游兼容版本。上游发布兼容修复后移除相应覆盖，重新生成锁文件。使用 `pnpm install --frozen-lockfile`、`node scripts/dev/check-overrides.mjs`、`pnpm audit --json`、官网生产构建和远端供应链作业验证。回退时同步恢复两个版本文件并重新审计，存在高危或严重告警时停止交付。

2026-12-24 更新：`domutils` 4.0.2 及以下有高危漏洞，svgo 4.1.0 仍要求 css-select 6。增加两条构建期覆盖：`svgo>css-select` 7.0.0，`css-select>domutils` 4.1.2。svgo 实际压缩和官网构建通过。上游更新依赖后删除。

2027-01-01 更新：CI 的依赖检查报告 `node-forge` 和 `ws` 有高危漏洞。`listhen>node-forge` 升到 1.5.0，`@nuxt/devtools>ws` 升到 8.23.4，范围和原主版本不变。依赖检查和官网构建通过。
