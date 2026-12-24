<script setup lang="ts">
import type { ThemeMode } from "@englishflow/design-tokens";
const copy = useSiteCopy();
const route = useRoute();
const { officialThemeController } = useNuxtApp().$foundation;
const appearance = ref(false);
const theme = ref(officialThemeController.theme);
const groups = computed(() => [
  { title: copy.value.footer.learn, links: [
    { path: "/courses", label: copy.value.nav.courses },
    { path: "/method", label: copy.value.nav.method },
    { path: "/download", label: copy.value.nav.devices },
    { path: "/pricing", label: copy.value.nav.member },
  ] },
  { title: copy.value.footer.support, links: [
    { path: "/help", label: copy.value.footer.helpCenter },
    { path: "/announcements", label: copy.value.footer.announcements },
    { path: "/about", label: copy.value.footer.about },
  ] },
  { title: copy.value.footer.legal, links: [
    { path: "/terms", label: copy.value.footer.terms },
    { path: "/privacy", label: copy.value.footer.privacy },
    { path: "/minors", label: copy.value.footer.minors },
    { path: "/compliance", label: copy.value.footer.compliance },
  ] },
]);
const themes = computed<ReadonlyArray<{ value: ThemeMode; label: string }>>(() => [
  { value: "system", label: copy.value.appearance.system },
  { value: "light", label: copy.value.appearance.light },
  { value: "dark", label: copy.value.appearance.dark },
  { value: "high-contrast", label: copy.value.appearance.contrast },
]);
let stop: (() => void) | undefined;
onMounted(() => { stop = officialThemeController.subscribe((state) => { theme.value = state.theme; }); });
onBeforeUnmount(() => stop?.());
</script>

<template>
  <footer class="footer" data-page-body>
    <div class="wrap">
      <div class="main">
        <div class="about"><SiteBrand /><p>{{ copy.footer.audience }}</p></div>
        <nav class="groups" :aria-label="copy.footer.label">
          <div v-for="group in groups" :key="group.title">
            <h2>{{ group.title }}</h2>
            <ul><li v-for="link in group.links" :key="link.path"><NuxtLink :to="link.path" :aria-current="route.path === link.path ? 'page' : undefined">{{ link.label }}</NuxtLink></li></ul>
          </div>
        </nav>
      </div>
      <div class="bottom">
        <p>{{ copy.footer.copyright }}</p>
        <p class="filing">{{ copy.footer.filing }}</p>
        <button type="button" @click="appearance = true">{{ copy.footer.appearance }}</button>
      </div>
    </div>
    <SiteModal :open="appearance" :title="copy.appearance.title" @close="appearance = false">
      <fieldset class="themes">
        <legend>{{ copy.appearance.note }}</legend>
        <label v-for="option in themes" :key="option.value">
          <input type="radio" name="site-theme" :value="option.value" :checked="theme === option.value" @change="officialThemeController.setTheme(option.value)" />
          <span>{{ option.label }}</span>
        </label>
      </fieldset>
    </SiteModal>
  </footer>
</template>

<style scoped>
.footer { background: var(--site-soft); padding: 36px 0 20px; font-size: 14px; line-height: 22px; color: var(--site-muted); }
.main { display: flex; justify-content: space-between; gap: 48px; }
.about { display: grid; gap: 10px; align-content: start; }
.groups { display: flex; gap: 96px; }
.groups h2 { margin: 0; color: var(--site-ink); font-size: 14px; line-height: 22px; font-weight: 700; }
.groups ul { margin: 0; padding: 0; list-style: none; }
.groups a { display: inline-block; padding: 3px 0; }
.groups li:first-child { margin-top: 3px; }
.groups a:hover, .bottom button:hover { color: var(--site-brand); text-decoration: underline; text-underline-offset: 3px; }
.groups a[aria-current] { color: var(--site-brand); }
.bottom { display: flex; align-items: center; gap: 24px; margin-top: 21px; padding-top: 10px; border-top: 1px solid var(--site-line); }
.filing { margin-left: auto; }
.bottom button { min-height: 32px; padding: 4px 0; font-size: 14px; line-height: 22px; }
.themes { margin: 0; padding: 0; border: 0; }
.themes legend { margin-bottom: 8px; padding: 0; color: var(--site-muted); }
.themes label { display: flex; align-items: center; gap: 12px; min-height: 48px; border-top: 1px solid var(--site-line); color: var(--site-ink); font-size: 16px; cursor: pointer; }
.themes input { width: 20px; height: 20px; margin: 0; accent-color: var(--site-brand-fill); }
@media (max-width: 900px) and (min-width: 768px) { .groups { gap: 48px; } }
@media (max-width: 767px) {
  .footer { padding: 28px 0 24px; }
  .main { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; gap: 18px; }
  .about { gap: 18px; }
  .groups { justify-content: space-between; gap: 16px; }
  .groups a { padding: 4px 0; }
  .groups li:first-child { margin-top: 4px; }
  .bottom { display: block; margin-top: 14px; padding-top: 0; border-top: 0; }
  .bottom button { min-height: 44px; }
}
</style>
