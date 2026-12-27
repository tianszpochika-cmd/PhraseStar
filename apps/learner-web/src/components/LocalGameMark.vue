<script setup lang="ts">
import type { LocalGameCode } from '../../../../packages/domain/src/local-game/session'
defineProps<{ code: LocalGameCode }>()
</script>

<template>
  <svg class="game-mark" viewBox="0 0 92 78" fill="none" stroke="currentColor" stroke-width="2.5"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="46" cy="39" r="32" fill="currentColor" fill-opacity=".10" stroke="none" />
    <path d="M15 43C-10 75 65 65 83 37Q91 21 72 23" stroke-opacity=".55" stroke-width="1.5" />
    <path fill="currentColor" stroke="none" d="M75 7Q76 15 84 16Q76 17 75 25Q74 17 66 16Q74 15 75 7M13 18Q14 23 19 24Q14 25 13 30Q12 25 7 24Q12 23 13 18" />
    <g v-if="code === 'SENTENCE_TRAIN'">
      <path d="M24 47h45M27 45V24h16v9h18q5 0 5 5v7M24 24h22M56 33v-7h5v7" />
      <path d="M32 29h6v7h-6zM50 38h8" fill="currentColor" />
      <circle cx="34" cy="51" r="5" fill="var(--v2-card)" /><circle cx="58" cy="51" r="5" fill="var(--v2-card)" />
    </g>
    <g v-else-if="code === 'WORD_MATCH'">
      <rect x="23" y="25" width="26" height="29" rx="5" transform="rotate(-12 23 25)" fill="var(--v2-card)" />
      <rect x="46" y="20" width="26" height="29" rx="5" transform="rotate(12 46 20)" fill="var(--v2-card)" />
      <path d="m30 39 4-11 5 9m-7-3 5-1M49 37l4 5 10-9" />
    </g>
    <g v-else-if="code === 'WORD_DEFENSE'">
      <path d="M46 18Q52 25 64 26V37Q63 52 46 60Q29 52 28 37V26Q39 25 46 18Z" fill="var(--v2-card)" />
      <path d="M46 28Q47 37 56 38Q47 39 46 48Q45 39 36 38Q45 37 46 28" fill="currentColor" />
    </g>
    <g v-else>
      <path d="M29 28h10a6 6 0 1 1 11 0h10v10a6 6 0 1 1 0 10v8H48a6 6 0 1 0-9 0H27V45a6 6 0 1 0 0-9v-8z" fill="var(--v2-card)" />
      <path d="M40 39h10" />
    </g>
  </svg>
</template>

<style scoped>
.game-mark { width:5rem; flex:none; color:var(--v2-brand) }
</style>
