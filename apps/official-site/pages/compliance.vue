<script setup lang="ts">
import { fillCopy } from "@englishflow/i18n/official-site";
const copy = useSiteCopy();
const { loadState, load, getFacet } = usePublicProjection("compliance");
const facet = computed(() => getFacet("compliance"));
const readable = computed(() => ["ready", "recovery"].includes(facet.value.state));
const notices = computed(() => readable.value ? loadState.value.projection.complianceNotices : []);
</script>
<template>
  <LegalPage kind="compliance">
    <section v-if="notices.length" class="notices">
      <h2>{{ copy.legal.compliance.noticesTitle }}</h2>
      <p v-if="facet.state === 'recovery'" role="status">{{ copy.state.recovery }}</p>
      <article v-for="notice in notices" :key="notice.id"><h3>{{ notice.title }}</h3><p>{{ notice.description }}</p></article>
      <p v-if="facet.updatedAt" class="small">{{ fillCopy(copy.state.updated, { time: facet.updatedAt.slice(0, 10) }) }}</p>
    </section>
    <PublicStatus v-else-if="!['ready', 'empty', 'loading'].includes(facet.state)" :state="facet.state" :title="copy.legal.compliance.errorTitle" :message="copy.legal.compliance.errorNote" @retry="load" />
  </LegalPage>
</template>
<style scoped>
.notices { display: grid; gap: 12px; }
h2 { margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
h3 { margin: 0; color: var(--site-ink); font-size: 16px; line-height: 28px; }
article { padding-top: 12px; border-top: 1px solid var(--site-line); overflow-wrap: anywhere; }
</style>
