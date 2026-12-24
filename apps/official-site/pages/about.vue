<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
useOfficialSeo({ title: copy.value.about.seoTitle, description: copy.value.about.lead, path: "/about" });
</script>
<template>
  <div>
    <section class="wrap intro">
      <PageTitle :title="copy.about.title" :lead="copy.about.lead" />
      <PointList :points="copy.about.points" />
      <p class="small">{{ copy.about.operator }}</p>
    </section>
    <GuideBar :title="copy.about.guideTitle" :note="copy.about.guideNote">
      <NuxtLink to="/#quick-trial" class="btn">{{ copy.member.tryAction }}<SiteIcon name="arrow-right" /></NuxtLink>
    </GuideBar>
  </div>
</template>
<style scoped>
.intro { display: grid; gap: 28px; padding: 48px 0 40px; }
@media (max-width: 767px) { .intro { gap: 20px; padding: 28px 0 32px; } }
</style>
