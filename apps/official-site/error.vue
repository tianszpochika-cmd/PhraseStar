<script setup lang="ts">
import { renderOfficialSiteTokenStyle } from "~/utils/design-system";
import { resolvePublicThemeMode } from "~/utils/public-projection";

const props = defineProps<{ error: { statusCode?: number; statusMessage?: string } }>();
const copy = useSiteCopy();
const route = useRoute();
const themeCookie = useCookie<string>("yx.public.theme");
const theme = resolvePublicThemeMode(route.query.theme ?? themeCookie.value);
const { officialThemeController, officialThemeAdapter } = useNuxtApp().$foundation;
const missing = computed(() => props.error.statusCode === 404);
const text = computed(() => missing.value
  ? { title: copy.value.error.missingTitle, note: copy.value.error.missingNote, sentence: copy.value.error.missingSentence, meaning: copy.value.error.missingMeaning }
  : { title: copy.value.error.brokenTitle, note: copy.value.error.brokenNote, sentence: copy.value.error.brokenSentence, meaning: copy.value.error.brokenMeaning });
useHead({
  title: copy.value.error.seoTitle,
  meta: [{ name: "robots", content: "noindex, nofollow" }],
  htmlAttrs: { lang: "zh-CN", "data-theme": theme === "system" ? undefined : theme },
  style: [{ id: "englishflow-official-error-tokens", textContent: `:root{${renderOfficialSiteTokenStyle()}}` }],
  script: theme === "system" ? [{
    id: "englishflow-official-error-theme-bootstrap",
    textContent: 'document.documentElement.dataset.theme=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";',
  }] : [],
});
onMounted(() => {
  officialThemeController.restore();
  if (route.query.theme !== undefined)
    officialThemeController.setTheme(resolvePublicThemeMode(route.query.theme));
  officialThemeAdapter.sync();
});
/** Leaves the error state before following any link in the shared header, footer or page. */
function leave(event: MouseEvent) {
  const link = (event.target as Element).closest?.("a[href]");
  const href = link?.getAttribute("href");
  if (!href?.startsWith("/") || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  event.stopPropagation();
  void clearError({ redirect: href });
}
</script>
<template>
  <div class="site-shell" @click.capture="leave">
    <SiteHeader />
    <main id="main-content" tabindex="-1" data-page-body>
      <section class="wrap missing">
        <div>
          <h1>{{ text.title }}</h1>
          <p>{{ text.note }}</p>
          <div class="actions">
            <NuxtLink to="/" class="btn">{{ copy.error.home }}<SiteIcon name="arrow-right" /></NuxtLink>
            <NuxtLink to="/courses" class="link">{{ copy.error.courses }}<SiteIcon name="arrow-right" /></NuxtLink>
          </div>
        </div>
        <div class="sentence"><p lang="en">{{ text.sentence }}</p><p>{{ text.meaning }}</p></div>
      </section>
    </main>
    <SiteFooter />
  </div>
</template>
<style scoped>
.missing { display: flex; align-items: center; justify-content: space-between; gap: 64px; padding: 72px 0; }
.missing > :first-child { flex: 0 1 540px; }
h1 { margin: 0 0 14px; color: var(--site-ink); font-size: 40px; line-height: 54px; }
h1 + p { color: var(--site-muted); }
.actions { display: flex; align-items: center; gap: 20px; margin-top: 14px; }
.sentence { flex: 0 1 676px; padding: 32px; border-radius: 20px; background: var(--site-tint); }
.sentence p[lang] { margin-bottom: 4px; color: var(--site-brand); font-size: 32px; line-height: 44px; font-weight: 700; }
@media (max-width: 1100px) and (min-width: 768px) { .missing { gap: 32px; } .sentence p[lang] { font-size: 24px; line-height: 34px; } }
@media (max-width: 767px) {
  .missing { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; gap: 24px; padding: 40px 0 48px; }
  h1 { margin-bottom: 10px; font-size: 28px; line-height: 38px; }
  .actions { margin-top: 10px; }
  .sentence { padding: 20px; }
  .sentence p[lang] { font-size: 24px; line-height: 34px; }
}
</style>
