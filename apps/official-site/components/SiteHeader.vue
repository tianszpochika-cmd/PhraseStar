<script setup lang="ts">
const copy = useSiteCopy();
const { authLink } = useOfficialSiteLinks();
const route = useRoute();
const menu = ref(false);
const toggle = ref<HTMLButtonElement>();
const links = computed(() => [
  { path: "/courses", label: copy.value.nav.courses },
  { path: "/method", label: copy.value.nav.method },
  { path: "/download", label: copy.value.nav.devices },
  { path: "/help", label: copy.value.nav.help },
]);
const menuLinks = computed(() => [...links.value, { path: "/pricing", label: copy.value.nav.member }]);
const isCurrent = (path: string) => route.path === path || route.path.startsWith(`${path}/`);

function close(restoreFocus = false) {
  if (!menu.value) return;
  menu.value = false;
  if (restoreFocus) toggle.value?.focus();
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") close(true);
}
let wide: MediaQueryList | undefined;
const onWide = () => { if (wide?.matches) close(); };
onMounted(() => {
  wide = matchMedia("(min-width: 768px)");
  wide.addEventListener("change", onWide);
});
onBeforeUnmount(() => {
  wide?.removeEventListener("change", onWide);
  setBackground(false);
});
/** The open menu covers the page, so nothing behind it may scroll or take focus. */
function setBackground(hidden: boolean) {
  if (!import.meta.client) return;
  document.documentElement.classList.toggle("menu-open", hidden);
  for (const element of document.querySelectorAll<HTMLElement>("[data-page-body]")) element.inert = hidden;
}
watch(menu, setBackground);
watch(() => route.fullPath, () => close());
</script>

<template>
  <header class="header" @keydown="onKeydown">
    <div class="bar">
      <SiteBrand />
      <nav class="links" :aria-label="copy.nav.label">
        <NuxtLink v-for="link in links" :key="link.path" :to="link.path" :aria-current="isCurrent(link.path) ? 'page' : undefined">{{ link.label }}</NuxtLink>
      </nav>
      <div class="account">
        <NuxtLink class="login" :to="authLink()" external>{{ copy.nav.login }}</NuxtLink>
        <SiteStartButton class="start" :icon-size="18" :class="{ 'start--hidden': menu }" />
        <button
          ref="toggle"
          type="button"
          class="toggle"
          aria-controls="site-menu"
          :aria-expanded="menu"
          :aria-label="menu ? copy.nav.close : copy.nav.menu"
          @click="menu = !menu"
        ><SiteIcon :name="menu ? 'close' : 'menu'" :size="24" /></button>
      </div>
    </div>
    <div v-show="menu" id="site-menu" class="menu">
      <nav :aria-label="copy.nav.label">
        <NuxtLink v-for="link in menuLinks" :key="link.path" :to="link.path" :aria-current="isCurrent(link.path) ? 'page' : undefined" @click="close()">
          {{ link.label }}<SiteIcon name="chevron-right" :size="18" />
        </NuxtLink>
      </nav>
      <div class="menu-actions">
        <SiteStartButton @click="close()" />
        <NuxtLink class="btn btn-soft" :to="authLink()" external>{{ copy.nav.login }}</NuxtLink>
      </div>
    </div>
  </header>
</template>

<style scoped>
.header { position: sticky; top: 0; z-index: 20; background: var(--site-page); border-bottom: 1px solid var(--site-line); }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 24px; width: min(1280px, 100% - 160px); height: 71px; margin: 0 auto; }
.links { display: flex; gap: 32px; }
.links a { position: relative; padding: 18px 10px; color: var(--site-text); line-height: 24px; font-weight: 500; }
.links a::after { content: ""; position: absolute; left: 50%; bottom: 10px; width: 22px; height: 4px; margin-left: -11px; border-radius: 2px; }
.links a:hover { color: var(--site-brand); }
.links a[aria-current] { color: var(--site-brand); font-weight: 700; }
.links a[aria-current]::after { background: var(--site-brand); }
.account { display: flex; align-items: center; gap: 20px; }
.login { padding: 10px 8px; color: var(--site-ink); line-height: 24px; font-weight: 500; }
.login:hover { color: var(--site-brand); }
.start { gap: 10px; min-height: 44px; padding: 10px 20px; }
.toggle { display: none; place-items: center; width: 44px; height: 44px; border-radius: 12px; color: var(--site-ink); }
.menu { display: none; }
@media (max-width: 1100px) {
  .bar { width: calc(100% - 64px); }
  .links { gap: 12px; }
}
@media (max-width: 767px) {
  .bar { width: auto; height: 59px; margin: 0 12px 0 20px; }
  .links, .login { display: none; }
  .account { gap: 6px; }
  .start :deep(.icon) { display: none; }
  .start--hidden { display: none; }
  .toggle { display: grid; }
  .menu { display: block; position: fixed; inset: 60px 0 0; overflow-y: auto; background: var(--site-page); }
  .menu nav { padding: 4px 20px; }
  .menu nav a { display: flex; align-items: center; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid var(--site-line); color: var(--site-ink); font-size: 18px; line-height: 28px; font-weight: 700; }
  .menu nav a[aria-current] { color: var(--site-brand); }
  .menu nav .icon { color: var(--site-muted); }
  .menu-actions { display: grid; gap: 10px; padding: 20px; }
}
@media (max-width: 767px) and (min-width: 480px) { .bar { margin-inline: 32px 24px; } .menu nav, .menu-actions { padding-inline: 32px; } }
</style>
