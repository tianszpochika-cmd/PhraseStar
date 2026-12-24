import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..", "..");
const read = (path) => readFile(join(root, path), "utf8");

async function collect(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (
      entry.isDirectory() &&
      ![".nuxt", ".output", "node_modules", "dist"].includes(entry.name)
    )
      files.push(...(await collect(path)));
    else if (/\.(mjs|ts|vue)$/.test(entry.name)) files.push(path);
  }
  return files;
}

test("official site reads a controlled Gateway base URL and restores locale/theme", async () => {
  const gateway = await read("apps/official-site/utils/gateway.ts");
  const links = await read(
    "apps/official-site/composables/useOfficialSiteLinks.ts",
  );
  const publicProjection = await read(
    "apps/official-site/server/api/public-projection.get.ts",
  );
  const foundation = await read("apps/official-site/utils/v2-foundation.ts");
  const app = await read("apps/official-site/app.vue");
  assert.match(gateway, /resolveGatewayBaseUrl/);
  assert.match(publicProjection, /resolveGatewayBaseUrl/);
  assert.match(links, /buildLearnerLoginLink/);
  assert.match(foundation, /localeStorage: browserStorage/);
  assert.match(foundation, /storage: browserStorage/);
  assert.match(app, /officialI18nAdapter\.restore\(\)/);
  assert.match(app, /officialThemeController\.restore\(\)/);
});

test("clyunedev official image builds mobile handoff with the public mobile origin", async () => {
  const compose = await read("infra/docker/clyunedev/docker-compose.core.yml");
  const dockerfile = await read("infra/docker/clyunedev/Dockerfile.official-site");
  assert.match(compose, /NUXT_PUBLIC_MOBILE_H5_URL:\s+https:\/\/mobile\.clyunedev\.com/);
  assert.match(dockerfile, /ARG NUXT_PUBLIC_MOBILE_H5_URL/);
  assert.match(dockerfile, /NUXT_PUBLIC_MOBILE_H5_URL="\$\{NUXT_PUBLIC_MOBILE_H5_URL\}"/);
});

test("official site applies explicit URL locale/theme preferences after restore", async () => {
  const app = await read("apps/official-site/app.vue");
  const header = await read("apps/official-site/components/SiteHeader.vue");
  const links = await read("apps/official-site/composables/useOfficialSiteLinks.ts");
  assert.match(app, /route\.query\.locale/);
  assert.match(app, /route\.query\.theme/);
  assert.match(app, /resolvePublicUiLocale/);
  assert.match(app, /resolvePublicThemeMode/);
  assert.match(app, /officialI18nAdapter\.subscribe/);
  assert.match(app, /officialThemeController\.subscribe/);
  assert.match(header, /:to="authLink\(\)" external/);
  assert.match(links, /return buildLearnerLoginLink\(learnerWebUrl/);
  assert.doesNotMatch(header, /password|accessToken|refreshToken/i);
});

// R1-001 supersedes 8a689ec5's closed-account UI policy. Canonical auth rules remain unchanged.
test("R1-001 public entry links to learner registration and retains adult/read-only boundaries", async () => {
  const header = await read("apps/official-site/components/SiteHeader.vue");
  const start = await read("apps/official-site/pages/start.vue");
  const button = await read("apps/official-site/components/SiteStartButton.vue");
  const links = await read("apps/official-site/composables/useOfficialSiteLinks.ts");
  const home = await read("apps/official-site/pages/index.vue");
  const trial = await read("apps/official-site/components/TrialCard.vue");
  const copy = await read("packages/i18n/src/official-site.ts");
  assert.match(header, /SiteStartButton/);
  assert.match(header, /id="site-menu"/);
  assert.match(header, /:to="authLink\(\)" external/);
  assert.match(button, /path:\s*"\/start"/);
  assert.match(button, /data-start-entry/);
  assert.match(button, /preserveCampaignParams\(route\.query\)/);
  assert.match(button, /resolvePublicUiLocale/);
  assert.match(button, /resolvePublicThemeMode/);
  assert.doesNotMatch(button, /registerLink\(\)/);
  assert.match(start, /registerLink\(\)/);
  assert.match(links, /buildPublicLearningEntry/);
  assert.match(links, /buildLearnerLoginLink/);
  assert.match(start, /data-register-entry/);
  assert.match(start, /copy\.start\.points/);
  assert.match(home, /<TrialCard/);
  assert.match(home, /copy\.hero\.audience|copy\.home\.audience/);
  assert.match(trial, /id="quick-trial"/);
  assert.match(trial, /id="practice-example"/);
  assert.match(copy, /title: "2\. 确认年满 18 岁", note: "目前只对成年人开放。"/);
  assert.match(copy, /语学星目前只面向 18 岁以上的成人与大学生/);
  assert.match(copy, /试学可以随时重来，不计入每日任务/);
  assert.doesNotMatch(copy, /学习账号注册与登录(?:当前)?暂不可用|学习账号注册暂不可用/);
});

test("official site exposes all eight state semantics without color-only status", async () => {
  const state = await read("apps/official-site/utils/public-state.mjs");
  const helper = await read("apps/official-site/utils/ui-state.mjs");
  for (const value of [
    "loading",
    "empty",
    "error",
    "permission",
    "recovery",
    "offline",
    "success",
    "partial",
  ]) {
    assert.match(`${state}\n${helper}`, new RegExp(value));
  }
  assert.match(state, /toPublicUiState/);
  assert.match(state, /icon:/);
  assert.match(state, /role:/);
});

test("official site remains public read-only and has no client authority facts", async () => {
  const files = [
    "apps/official-site/app.vue",
    ...(
      await Promise.all(
        ["pages", "components", "composables", "utils", "server"].map(
          (directory) => collect(`apps/official-site/${directory}`),
        ),
      )
    ).flat(),
  ];
  const source = (await Promise.all(files.map(read))).join("\n");
  assert.doesNotMatch(
    source,
    /Math\.random|X-Role|X-Tenant|X-Owner|tenantId|ownerId/i,
  );
  assert.doesNotMatch(
    source,
    /createOrder|createPayment|createEntitlement|paymentCallback|webhook/i,
  );
  assert.doesNotMatch(source, /method\s*:\s*['"](?:POST|PUT|PATCH|DELETE)/i);
});
