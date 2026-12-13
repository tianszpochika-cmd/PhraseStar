<script setup lang="ts">
import { revisionText } from '@englishflow/i18n/r5'
const {locale}=useSiteText()
const copy=computed(()=>revisionText(locale.value))
</script>
<template>
  <section class="trial-note" data-trial-note>
    <div><strong>{{ copy.faq }}</strong><p>{{ copy.notice }}</p></div>
    <NuxtLink class="r5-control" to="/#quick-trial">{{ copy.try }} →</NuxtLink>
  </section>
</template>
<style scoped>
.trial-note { width:min(1140px,92%); margin:24px auto; display:flex; gap:20px; flex-wrap:wrap; align-items:center; justify-content:space-between; background:var(--r5-tint); border-radius:18px; padding:18px 24px; color:var(--r5-ink); }
.trial-note p { margin:5px 0 0; color:var(--r5-muted); line-height:1.55; }
.trial-note a { color:var(--r5-inverse); }
</style>
