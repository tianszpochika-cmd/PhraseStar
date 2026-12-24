import test from "node:test";
import assert from "node:assert/strict";
import { publicRoutes } from "../utils/site-content.mjs";
import { buildPublicLearningEntry } from "../utils/public-links.mjs";

// Current-source R1 contract. Uses the already running fixed-port site; never starts a runner.
// Use only registered loopback entry pairs. Pass the preview TLS certificate
// to Node via NODE_EXTRA_CA_CERTS instead of disabling certificate verification.
const preview = process.env.PHRASESTAR_PREVIEW === "R5";
const origin = preview ? "https://127.0.0.1:18192" : "http://127.0.0.1:18182";
const learnerOrigin = preview ? "https://127.0.0.1:18190" : "http://127.0.0.1:18180";
const routes = ["/", "/courses", "/pricing", "/download", "/announcements", "/about", "/compliance", "/status", "/privacy", "/terms", "/minors"];
const read = async (route) => {
  const response = await fetch(origin + route, { redirect: "manual" });
  assert.equal(response.status, 200, route + " must be directly 200");
  return response.text();
};

test("R1-001 PAGE canonical eleven original URLs remain direct 200 public pages", async () => {
  for (const route of routes) {
    assert.ok(publicRoutes.includes(route), route + " must be indexed");
    const html = await read(route);
    assert.match(html, /<h1[\s>]/, route + " has visible page content");
    assert.doesNotMatch(html, /type=["']password["']/i, route + " does not receive passwords");
  }
});

test("R1-001 publishes available courses and keeps closed price and download actions honest", async () => {
  const response = await fetch(origin + "/api/public-projection");
  assert.equal(response.status, 200);
  const catalogue = await response.json();
  assert.ok(Array.isArray(catalogue.projection.courses));
  const courses = await read("/courses");
  if (catalogue.projection.courses.length) {
    assert.match(courses, /id="published-courses-title"/);
    const headings = [...courses.matchAll(/<h3\b[^>]*>([^<]*)<\/h3>/g)].map((match) => match[1].trim());
    for (const course of catalogue.projection.courses) {
      const title = course.title.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
      assert.ok(headings.includes(title), "SSR renders the published course title");
    }
  } else {
    assert.doesNotMatch(courses, /id="published-courses-title"/);
    if (catalogue.facets.courses.state === "empty") {
      assert.match(courses, /课程准备中/);
      assert.match(courses, /正式课程还在准备/);
    }
  }
  const pricing = await read("/pricing");
  assert.match(pricing, /会员还没开放购买/);
  const download = await read("/download");
  assert.match(download, /打开浏览器就能用，不用安装/);
  for (const html of [pricing, download]) {
    assert.doesNotMatch(html, /href=["'][^"']*\.(?:apk|ipa|exe|dmg)(?:[?"'])/i);
    assert.doesNotMatch(html, /¥\s*\d|￥\s*\d|data-purchase|data-checkout/);
  }
});

test("R1-001 handoff to learner registration has adult boundary and controlled URL preferences", async () => {
  const query = "?locale=zh-CN&theme=dark&utm_source=r1-audit&returnTo=%2F%2Fevil.test&redirect=https%3A%2F%2Fevil.test&access_token=forbidden";
  const home = await read("/" + query);
  const homeHrefs = [...home.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  const start = homeHrefs.map((href) => new URL(href, origin)).find((url) =>
    url.origin === origin && url.pathname === "/start" && url.searchParams.get("utm_source") === "r1-audit");
  assert.ok(start, "header CTA first navigates to the official start page");
  assert.equal(start.searchParams.get("locale"), "zh-CN");
  assert.equal(start.searchParams.get("theme"), "dark");
  for (const key of ["access_token", "redirect", "returnTo", "owner", "tenant", "role"]) assert.equal(start.searchParams.has(key), false);
  const html = await read(start.pathname + start.search);
  assert.match(html, /确认年满 18 岁/);
  assert.match(html, /目前只对成年人开放/);
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  const registration = hrefs.map((h) => new URL(h, origin)).filter((u) => u.pathname === "/register");
  assert.ok(registration.length > 0, "actual SSR page exposes registration");
  for (const url of registration) {
    assert.equal(url.origin, learnerOrigin);
    assert.equal(url.searchParams.get("returnTo"), "/home");
    assert.equal(url.searchParams.get("uiLocale"), "zh-CN");
    assert.equal(url.searchParams.get("theme"), "dark");
    assert.equal(url.searchParams.get("utm_source"), "r1-audit");
    for (const key of ["access_token", "redirect", "owner", "tenant", "role"]) assert.equal(url.searchParams.has(key), false);
  }
  // Helper still rejects unsafe configured origins; the site doesn't build an arbitrary destination.
  assert.throws(() => buildPublicLearningEntry({ base: "javascript:alert(1)" }));
});
