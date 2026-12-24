import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

const siteRoot = join(import.meta.dirname, "..");
const read = (path) => readFile(join(siteRoot, path), "utf8");
const han = /\p{Script=Han}/u;

async function files(directory) {
  const result = [];
  for (const entry of await readdir(join(siteRoot, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await files(path));
    else result.push(path);
  }
  return result;
}

test("the bundled Chinese font covers every character in the site copy", async () => {
  const copy = await read("../../packages/i18n/src/official-site.ts");
  const included = new Set(await read("assets/fonts-source/site-characters.txt"));
  const missing = [...new Set(copy)].filter((character) => character > "~" && !included.has(character));
  assert.deepEqual(missing, [], "rerun assets/fonts-source/build.py after changing the copy");
  assert.ok((await stat(join(siteRoot, "public/fonts/NotoSansSC-site.woff2"))).size < 300_000);
});

test("pages keep copy in i18n and colours in design tokens", async () => {
  const sources = [...await files("pages"), ...await files("components"), "app.vue", "error.vue", "layouts/default.vue"];
  for (const path of sources.filter((name) => name.endsWith(".vue"))) {
    const source = await read(path);
    const template = source.slice(source.indexOf("<template>"), source.lastIndexOf("</template>")).replace(/<!--[\s\S]*?-->/g, "");
    assert.equal(han.test(template), false, `${path}: move Chinese copy to packages/i18n`);
    const style = source.slice(source.indexOf("<style"));
    if (source.includes("<style")) assert.doesNotMatch(style, /#[0-9a-f]{3,8}\b(?![\w-]*[\s"'\]]*\{)|\brgba?\(/i, `${path}: use --site-* tokens`);
  }
});

test("text roles reach 4.5:1 on their backgrounds in every theme", async () => {
  const css = (await read("../../packages/design-tokens/src/official-site.css")).replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [
    selector.trim(), Object.fromEntries([...body.matchAll(/--site-([\w-]+)\s*:\s*(#[0-9a-f]{6})/gi)].map((match) => [match[1], match[2]])),
  ]);
  const luminance = (hex) => [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const contrast = (a, b) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  const tones = ["green", "blue", "amber", "rose", "violet"];
  const pairs = [
    ...["ink", "text", "muted", "brand"].flatMap((ink) => ["page", "card", "soft", "hero", "tint", "control"].map((surface) => [ink, surface])),
    ...tones.flatMap((tone) => [[tone, `${tone}-soft`], [tone, "card"], ["text", `${tone}-soft`], ["muted", `${tone}-soft`]]),
    ["on-brand", "brand-fill"], ["on-brand", "brand-hover"], ["brand", "tint-hover"],
    ...["ink", "muted", "note", "amber", "violet", "green"].map((ink) => [`night-${ink}`, "night"]),
  ];
  const failures = [];
  for (const theme of ["light", "dark", "high-contrast"]) {
    const colours = Object.assign({}, ...rules.filter(([selector]) => selector === ":root" || selector.includes(`"${theme}"`)).map(([, values]) => values));
    for (const [ink, surface] of pairs) {
      assert.ok(colours[ink] && colours[surface], `${ink} / ${surface} is defined`);
      const ratio = contrast(colours[ink], colours[surface]);
      if (ratio < 4.5) failures.push(`${theme}: ${ink} on ${surface} ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});
