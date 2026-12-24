<script setup lang="ts">
withDefaults(defineProps<{ page?: boolean }>(), { page: false });
const copy = useSiteCopy();
</script>
<template>
  <section class="devices" :class="{ page }">
    <div class="wrap">
      <div class="copy">
        <component :is="page ? 'h1' : 'h2'"><span>{{ copy.devices.titleFirst }}</span><span>{{ copy.devices.titleSecond }}</span></component>
        <p>{{ copy.devices.lead }}</p>
        <NuxtLink v-if="!page" to="/download" class="link">{{ copy.devices.link }}<SiteIcon name="arrow-right" /></NuxtLink>
      </div>
      <div class="screens">
        <img class="web" src="/product/web-today.webp" :alt="copy.devices.webAlt" width="1198" height="748" :loading="page ? 'eager' : 'lazy'" />
        <img class="phone" src="/product/mobile-home.webp" :alt="copy.devices.phoneAlt" width="399" height="865" :loading="page ? 'eager' : 'lazy'" />
      </div>
    </div>
  </section>
</template>
<style scoped>
.devices { padding: 48px 0; background: var(--site-soft); }
.wrap { display: flex; align-items: center; justify-content: space-between; gap: 32px; }
.copy { flex: 0 1 500px; }
h1, h2 { margin: 0; color: var(--site-ink); }
.copy span { display: inline-block; }
h1 { font-size: 40px; line-height: 54px; }
h2 { font-size: 32px; line-height: 44px; }
.copy p { margin: 12px 0; color: var(--site-muted); }
.page .copy p { margin-bottom: 0; }
.screens { position: relative; flex: 0 1 640px; aspect-ratio: 640 / 384; }
img { position: absolute; height: auto; border: 1px solid var(--site-line); }
.web { top: 1.04%; left: 0; width: 90%; border-radius: 14px; }
.phone { right: 0; bottom: 0; width: 25.625%; border-radius: 20px; box-shadow: var(--site-shadow-device); }
@media (max-width: 1100px) and (min-width: 768px) { .page h1 { font-size: 32px; line-height: 44px; } h2 { font-size: 28px; line-height: 40px; } .screens { flex-basis: 52%; } .copy { flex-basis: 45%; } }
@media (max-width: 767px) {
  .devices { padding: 40px 0; }
  .wrap { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; gap: 20px; }
  h1 { font-size: 28px; line-height: 38px; }
  h2 { font-size: 24px; line-height: 34px; }
  .copy span { display: block; }
  .copy p { margin: 8px 0; }
  .screens { width: 100%; max-width: 480px; aspect-ratio: 350 / 226; }
  .web { top: 1.77%; width: 90.3%; border-radius: 10px; }
  .phone { width: 27.4%; border-radius: 14px; }
}
</style>
