<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
useOfficialSeo({ title: copy.value.method.seoTitle, description: copy.value.method.seoDescription, path: "/method" });
</script>
<template>
  <div>
    <StepList page :title="copy.method.title" :lead="copy.method.lead" />
    <ReviewBand />
    <section class="wrap level">
      <div class="section-title"><h2>{{ copy.method.levelTitle }}</h2></div>
      <PointList :points="copy.method.points" />
    </section>
    <StartBand />
  </div>
</template>
<style scoped>
.level { display: grid; gap: 24px; padding: 56px 0 40px; }
@media (max-width: 767px) { .level { gap: 16px; padding: 40px 0 32px; } }
</style>
