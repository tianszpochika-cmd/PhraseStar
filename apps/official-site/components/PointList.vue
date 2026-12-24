<script setup lang="ts">
defineProps<{ points: ReadonlyArray<{ title: string; note: string }>; label?: string }>();
</script>
<template>
  <ul class="points" :aria-label="label">
    <li v-for="point in points" :key="point.title"><h3>{{ point.title }}</h3><p>{{ point.note }}</p></li>
  </ul>
</template>
<style scoped>
.points { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 32px; margin: 0; padding: 0; list-style: none; }
li { padding: 16px 0; border-top: 1px solid var(--site-line); }
h3 { margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
p { margin-top: 4px; color: var(--site-muted); }
@media (max-width: 767px) { .points { grid-template-columns: 1fr; gap: 0; } li { padding: 14px 0; } h3 { font-size: 18px; line-height: 28px; } }
</style>
