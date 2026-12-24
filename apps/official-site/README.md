# 语学星官方网站

官网使用 Vue 3、TypeScript 与 Nuxt SSR。sitemap 列出 20 个公开地址。

**界面以 2026-12-24 的[设计定稿基线](../../docs/06-design/design-baseline-2026-12-24.md#官网定稿要点)为准，代码已按它改造。** 页面与文件的对应关系见基线中的“对应代码”表。本地测试通过不代表真实服务联调或部署完成。

## 本地启动和验证

在仓库根目录运行：

```sh
pnpm --filter @englishflow/official-site dev
pnpm --filter @englishflow/official-site build
pnpm --filter @englishflow/official-site exec nuxi typecheck
pnpm --filter @englishflow/official-site test:website
```

官网默认绑定 `http://127.0.0.1:18182/`；端口冲突时退出，不自动换端口。完整后端不是浏览和使用官网本地示例的前提；公开投影不可用时显示对应状态，不将示例当成真实业务数据。

R1 的 11 个原始公开地址及注册跳转还可使用下面的运行时检查。它只访问**已在固定端口运行的受控站点**，其中空目录文案断言要求提供受控空投影；不会启动或停止服务，也不能代替真实 Gateway / IAM 联调。

```sh
pnpm --filter @englishflow/official-site exec node --import ../../scripts/dev/register-typescript.mjs --test tests/r1-001.test.mjs
```

改动界面后，在已启动的官网上运行浏览器回归。它检查全部页面在四种宽度和三种主题下的排版，以及试学、菜单、时长、帮助、外观和失败重试：

```sh
OFFICIAL_SITE_SCREENSHOTS=.runtime/official-site-browser node apps/official-site/tests/browser/site-regression.cjs
```

截图只写到指定目录，不进入 Git。

## 公开页面与边界

| 路由 | 内容 |
| --- | --- |
| `/` | 首页、无需登录的练习示例和 FAQ |
| `/courses`、`/courses/:id` | 六个学习方向介绍，以及来自公开投影的已发布课程；未知方向返回 404，方向介绍不是课程详情 API |
| `/method` | 学习方式介绍。旧地址 `/world` 转到这里 |
| `/start` | 学习端注册/登录入口与公开示例 |
| `/pricing`、`/download` | 独立公开信息页；按服务端发布状态只读展示价格或渠道说明，不创建订单、支付或安装包动作 |
| `/help`、`/about`、`/announcements`、`/status` | 帮助、产品说明、公开公告和服务动态说明 |
| `/privacy`、`/terms`、`/minors`、`/compliance` | 公开说明、成人资格和合规公示 |
| `/robots.txt`、`/sitemap.xml` | 抓取规则及公开地址 |

官网只面向 18 岁以上成人与大学生；注册后仍需学习端服务端成人资格校验，通过前不开放学习能力。公共“开始学习”按钮先进入官网 `/start`，该页的注册和登录入口再构造受控学习端链接；官网不接收密码、不保存业务 Token。互动示例在本地运行，不保存正式学习记录。

公开内容与合规信息由 content-service 拥有，商业目录由 commerce-service 拥有，外部访问经 Gateway；官网 BFF 仅做公开读取、状态归一化和字段过滤。空、错误、权限、维护、恢复与独立价格状态分别处理。真实上游回包和端到端业务是否可用，必须另行联调，不由本地模拟测试推断。

## 配置

| 环境变量 | 默认值 / 用途 |
| --- | --- |
| `NUXT_PUBLIC_SITE_URL` | `http://127.0.0.1:18182`，canonical 与换设备地址 |
| `NUXT_PUBLIC_LEARNER_WEB_URL` | `http://127.0.0.1:18180`，学习 Web 入口 |
| `NUXT_PUBLIC_MOBILE_H5_URL` | `http://127.0.0.1:18183`，手机学习入口 |
| `NUXT_PUBLIC_GATEWAY_BASE_URL` | `http://127.0.0.1:18070/api/v1`，公开 Gateway 地址 |
| `NUXT_GATEWAY_INTERNAL_BASE_URL` | 服务端可选的内部 Gateway 地址，不输出到客户端 |
| `NUXT_PUBLIC_PROJECTION_PATH` | `/public/site/projection` |
| `NUXT_PUBLIC_LINK_ORIGINS` | 额外允许的公开链接来源，逗号分隔 |

公开链接与回跳按来源、路径和参数白名单处理；上游读取超时为 2.5 秒。公司名称遵循用户确认的设计稿；备案和完整法律文件仍以核实后的正式公示为准，不虚构编号。

`robots.txt` 与 `sitemap.xml` 由服务端按运行时 `NUXT_PUBLIC_SITE_URL` 生成，与页面 canonical 使用同一配置；生产构建不预渲染这两个地址。

## 文案、颜色和素材

- 文案全部在 `packages/i18n/src/official-site.ts`，页面里不写中文。其他界面语言目前回退中文，界面语言与学习内容语言分开。
- 颜色全部在 `packages/design-tokens/src/official-site.css`（`--site-*`），包含浅色、深色和高对比，页面里不写色值。
- **改过文案后要重建中文字体**，否则新增的字会用系统字体：`python3 apps/official-site/assets/fonts-source/build.py`（需要 `pip install fonttools brotli`）。漏掉时 `test:website` 会报出缺哪些字。后台发布的课程名等内容不在子集内，缺字时使用系统字体。
- `public/product/` 是从学习 Web 和移动端定稿截取的产品图，图中数据是示例。产品界面改版后需重新截取。
- `@englishflow/performance` 提供四级画质，按设备能力选初始档，并遵循系统的减少动态效果和已保存的偏好。运行中自动降档未接入，低配真机未验收。
