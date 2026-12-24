<script setup lang="ts">
import { computed } from 'vue'
import { verifiedPracticeCopy } from '@englishflow/i18n/verified-practice'
import { useLearningUi } from '../platform/learning-ui'

/** An empty practice page points to the real course shelf. It never names a course itself. */
const ui = useLearningUi()
const copy = computed(() => verifiedPracticeCopy(ui.locale.value === 'en-US'))
</script>

<template>
  <section class="bridge-panel" :aria-label="copy.shelfTitle">
    <p>{{ copy.shelfReason }}</p>
    <RouterLink class="button button--primary" :to="{ name: 'courses' }">{{ copy.shelf }}</RouterLink>
  </section>
</template>

<style scoped>
.bridge-panel { display: grid; justify-items: start; gap: var(--v2-space-3); margin-top: var(--v2-space-3); }
.bridge-panel p { margin: 0; color: var(--v2-mut); }
</style>
