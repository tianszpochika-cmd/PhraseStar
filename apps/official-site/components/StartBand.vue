<script setup lang="ts">
import { fillCopy } from "@englishflow/i18n/official-site";
import type { DailyMinutes } from "~/utils/directions";
const copy = useSiteCopy();
const minutes = ref<DailyMinutes>(5);
</script>
<template>
  <section class="band wrap">
    <div class="box">
      <div><h2>{{ fillCopy(copy.start.bandTitle, { n: minutes }) }}</h2><p>{{ copy.start.bandNote }}</p></div>
      <div class="actions">
        <MinutesPicker v-model="minutes" />
        <SiteStartButton :minutes="minutes" :label="fillCopy(copy.start.bandAction, { n: minutes })" />
      </div>
    </div>
  </section>
</template>
<style scoped>
.band { margin-bottom: 56px; }
.box { display: flex; align-items: center; justify-content: space-between; gap: 32px; padding: 32px 40px; border-radius: 20px; background: var(--site-tint); }
h2 { margin: 0; color: var(--site-ink); font-size: 32px; line-height: 44px; }
p { margin-top: 2px; color: var(--site-text); }
.actions { display: flex; align-items: center; gap: 20px; }
:root[data-theme="high-contrast"] .box { border: 1px solid var(--site-line); }
@media (max-width: 1100px) and (min-width: 768px) { .box { display: grid; gap: 20px; padding: 28px 32px; } }
@media (max-width: 767px) {
  .band { margin-bottom: 40px; }
  .box { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; gap: 16px; padding: 24px; }
  h2 { font-size: 24px; line-height: 34px; }
  .actions { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .actions :deep(.btn) { justify-self: start; }
}
</style>
