<script setup lang="ts">
import { fillCopy } from "@englishflow/i18n/official-site";
import { dailyMinutes, type DailyMinutes } from "~/utils/directions";
const minutes = defineModel<DailyMinutes>({ required: true });
const copy = useSiteCopy();
</script>
<template>
  <div class="minutes" role="group" :aria-label="copy.start.group">
    <button v-for="value in dailyMinutes" :key="value" type="button" :aria-pressed="minutes === value" @click="minutes = value">
      <span class="long">{{ fillCopy(copy.start.minutes, { n: value }) }}</span><span class="short" aria-hidden="true">{{ fillCopy(copy.start.minutesShort, { n: value }) }}</span>
    </button>
  </div>
</template>
<style scoped>
.minutes { display: flex; gap: 8px; }
button { min-height: 48px; padding: 12px 21px; border-radius: 12px; background: var(--site-card); box-shadow: inset 0 0 0 1px var(--site-control-line); color: var(--site-ink); line-height: 24px; font-weight: 700; white-space: nowrap; }
button:hover:not([aria-pressed="true"]) { box-shadow: inset 0 0 0 1px var(--site-brand); }
button[aria-pressed="true"] { background: var(--site-brand-fill); box-shadow: none; color: var(--site-on-brand); }
.short { display: none; }
@media (max-width: 767px) {
  button { flex: 1 1 0; min-width: 0; padding-inline: 0; }
  .short { display: inline; }
  .long { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
}
</style>
