<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
type LegalKind = "privacy" | "terms" | "minors" | "compliance";
const props = defineProps<{ kind: LegalKind }>();
const copy = useSiteCopy();
const kinds: readonly LegalKind[] = ["privacy", "terms", "minors", "compliance"];
const page = computed(() => copy.value.legal[props.kind]);
useOfficialSeo({ title: page.value.seoTitle, description: page.value.lead, path: `/${props.kind}` });
</script>
<template>
  <section class="wrap page">
    <PageTitle :title="page.title" :lead="page.lead" />
    <div class="body">
      <nav class="side-nav" :aria-label="copy.legal.navigation">
        <NuxtLink v-for="item in kinds" :key="item" :to="`/${item}`" :aria-current="item === kind ? 'page' : undefined">{{ copy.legal[item].title }}</NuxtLink>
      </nav>
      <div class="text">
        <section v-for="section in page.sections" :key="section.title"><h2>{{ section.title }}</h2><p>{{ section.body }}</p></section>
        <slot />
      </div>
    </div>
  </section>
</template>
<style scoped>
.page { display: grid; gap: 28px; }
.body { display: grid; grid-template-columns: 200px minmax(0, 760px); gap: 56px; }
.text { display: grid; align-content: start; gap: 24px; }
h2 { margin: 0 0 4px; color: var(--site-ink); font-size: 20px; line-height: 30px; }
@media (max-width: 1100px) and (min-width: 768px) { .body { grid-template-columns: 180px minmax(0, 1fr); gap: 32px; } }
@media (max-width: 767px) { .page { gap: 16px; } .body { grid-template-columns: minmax(0, 1fr); gap: 20px; } .text { gap: 18px; } h2 { font-size: 18px; line-height: 28px; } }
</style>
