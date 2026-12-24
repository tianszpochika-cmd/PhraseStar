<script setup lang="ts">
const copy = useSiteCopy();
const route = useRoute();
const main = ref<HTMLElement>();
watch(() => route.path, async () => {
  await nextTick();
  if (!route.hash) main.value?.focus({ preventScroll: true });
});
</script>
<template>
  <div class="site-shell">
    <a class="skip-link" href="#main-content">{{ copy.skip }}</a>
    <SiteHeader />
    <main id="main-content" ref="main" tabindex="-1" data-page-body><slot /></main>
    <SiteFooter />
  </div>
</template>
