<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
useOfficialSeo({ title: copy.value.status.seoTitle, description: copy.value.status.lead, path: "/status" });
</script>
<template>
  <div>
    <section class="wrap intro"><PageTitle :title="copy.status.title" :lead="copy.status.lead" /></section>
    <GuideBar :title="copy.status.guideTitle" :note="copy.status.guideNote">
      <NuxtLink to="/announcements" class="btn">{{ copy.status.action }}<SiteIcon name="arrow-right" /></NuxtLink>
    </GuideBar>
  </div>
</template>
<style scoped>
.intro { padding: 48px 0 28px; }
@media (max-width: 767px) { .intro { padding: 28px 0 20px; } }
</style>
