<script setup lang="ts">
defineProps<{ title: string; note: string }>();
</script>
<template>
  <section class="guide wrap">
    <div class="box"><div><h2>{{ title }}</h2><p>{{ note }}</p></div><slot /></div>
  </section>
</template>
<style scoped>
.guide { margin-bottom: 56px; }
.box { display: flex; align-items: center; justify-content: space-between; gap: 32px; padding: 24px 32px; border-radius: 20px; background: var(--site-soft); }
h2 { margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
p { margin-top: 2px; color: var(--site-muted); }
.box > :deep(.btn) { flex: none; }
:root[data-theme="high-contrast"] .box { border: 1px solid var(--site-line); }
@media (max-width: 767px) { .guide { margin-bottom: 40px; } .box { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; justify-items: start; gap: 16px; padding: 20px; } h2 { font-size: 18px; line-height: 28px; } }
</style>
