import { designTokens } from "@englishflow/design-tokens";

const publicSiteUrl =
  process.env.NUXT_PUBLIC_SITE_URL || "http://127.0.0.1:18182";
const learnerWebUrl =
  process.env.NUXT_PUBLIC_LEARNER_WEB_URL || "http://127.0.0.1:18180";
const gatewayBaseUrl =
  process.env.NUXT_PUBLIC_GATEWAY_BASE_URL || "http://127.0.0.1:18070/api/v1";
const gatewayInternalBaseUrl = process.env.NUXT_GATEWAY_INTERNAL_BASE_URL || "";
const publicProjectionPath =
  process.env.NUXT_PUBLIC_PROJECTION_PATH || "/public/site/projection";
const publicLinkOrigins = (process.env.NUXT_PUBLIC_LINK_ORIGINS || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

export default defineNuxtConfig({
  vite: { server: { fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.runtime/**"] } } },
  compatibilityDate: "2024-04-03",
  devtools: { enabled: false },
  ssr: true,
  css: [
    "@englishflow/design-tokens/official-site.css",
    "~/assets/css/main.css",
  ],
  // The interactive world left the site with the 2026-12-24 design. Old links land on the method page.
  routeRules: { "/world": { redirect: { to: "/method", statusCode: 301 } } },
  runtimeConfig: {
    gatewayInternalBaseUrl,
    public: {
      siteUrl: publicSiteUrl,
      learnerWebUrl,
      mobileH5Url:
        process.env.NUXT_PUBLIC_MOBILE_H5_URL || "http://127.0.0.1:18183",
      gatewayBaseUrl,
      publicProjectionPath,
      publicLinkOrigins,
      downloadEnabled: process.env.NUXT_PUBLIC_DOWNLOAD_ENABLED !== "false",
    },
  },
  app: {
    head: {
      htmlAttrs: { lang: "zh-CN" },
      meta: [
        {
          name: "theme-color",
          content: designTokens.semantic.light.color.action.primary,
        },
        { name: "format-detection", content: "telephone=no" },
      ],
      link: [
        { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
        { rel: "preload", href: "/fonts/Inter-latin.woff2", as: "font", type: "font/woff2", crossorigin: "" },
        { rel: "preload", href: "/fonts/NotoSansSC-site.woff2", as: "font", type: "font/woff2", crossorigin: "" },
      ],
    },
  },
});
