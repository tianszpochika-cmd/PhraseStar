<script setup lang="ts">
const copy = useSiteCopy();
</script>
<template>
  <NuxtLink to="/" class="brand" :aria-label="copy.nav.home">
    <img src="/r5/logo.png" alt="" width="40" height="40" />
    <span class="brand-name"><strong>{{ copy.brand }}</strong><span lang="en">{{ copy.brandEnglish }}</span></span>
  </NuxtLink>
</template>
<style scoped>
.brand { display: inline-flex; align-items: center; gap: 10px; flex: none; min-height: 44px; }
.brand img { width: 40px; height: 40px; }
.brand-name { display: grid; }
.brand-name strong { color: var(--site-ink); font-family: var(--site-font-zh); font-size: 24px; line-height: 28px; }
.brand-name span { color: var(--site-brand); font-size: 13px; line-height: 16px; font-weight: 600; }
@media (max-width: 767px) {
  .brand img { width: 36px; height: 36px; }
  .brand-name strong { font-size: 20px; line-height: 24px; }
  .brand-name span { font-size: 12px; }
}
</style>
