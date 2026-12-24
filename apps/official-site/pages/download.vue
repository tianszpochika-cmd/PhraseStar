<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
const { loadState, getFacet, load } = usePublicProjection("download");
const facet = computed(() => {
  const value = getFacet("download");
  // A contradictory stale ready/empty response cannot establish the current catalog.
  return value.stale && ["ready", "empty"].includes(value.state) ? { ...value, state: "recovery" as const } : value;
});
const channels = computed(() => loadState.value.projection.downloadChannels.filter((channel) => channel.availability === "available"));
const catalogEmpty = computed(() => facet.value.state === "empty" || (facet.value.state === "ready" && !channels.value.length));
useOfficialSeo({ title: copy.value.devices.seoTitle, description: copy.value.devices.seoDescription, path: "/download" });
</script>
<template>
  <div>
    <DeviceBand page />
    <section class="wrap points"><PointList :points="copy.devices.points" /></section>
    <CatalogView kind="download" :state="facet.state" :empty="catalogEmpty" :updated-at="facet.updatedAt" :plans="[]" :channels="channels" @retry="load" />
    <section class="wrap questions">
      <h2>{{ copy.devices.faqTitle }}</h2>
      <FaqList :ids="['devices', 'app']" />
    </section>
  </div>
</template>
<style scoped>
.points { padding: 40px 0 8px; }
.questions { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 64px; padding: 56px 0; }
h2 { margin: 0; color: var(--site-ink); font-size: 32px; line-height: 44px; }
@media (max-width: 1100px) and (min-width: 768px) { .questions { grid-template-columns: 180px minmax(0, 1fr); gap: 32px; } }
@media (max-width: 767px) { .points { padding-top: 24px; } .questions { grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 40px 0; } h2 { font-size: 24px; line-height: 34px; } }
</style>
