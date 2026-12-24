<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
const { loadState, getFacet, load } = usePublicProjection("pricing");
const facet = computed(() => {
  const value = getFacet("pricing");
  // A contradictory stale ready/empty response cannot establish the current catalog.
  return value.stale && ["ready", "empty"].includes(value.state) ? { ...value, state: "recovery" as const } : value;
});
const plans = computed(() => [...new Map(
  [...loadState.value.projection.skus, ...loadState.value.projection.pricingPlans]
    .filter((plan) => plan.availability === "available")
    .map((plan) => [plan.skuId || plan.id, plan]),
).values()]);
const catalogEmpty = computed(() => facet.value.state === "empty" || (facet.value.state === "ready" && !plans.value.length));
useOfficialSeo({ title: copy.value.member.seoTitle, description: copy.value.member.seoDescription, path: "/pricing" });
</script>
<template>
  <div>
    <section class="wrap page">
      <PageTitle :title="copy.member.title" :lead="copy.member.lead" />
      <div class="compare">
        <div class="side">
          <h2>{{ copy.member.guestTitle }}</h2>
          <ul><li v-for="item in copy.member.guest" :key="item"><SiteIcon name="check" />{{ item }}</li></ul>
          <NuxtLink to="/#quick-trial" class="btn btn-soft">{{ copy.member.tryAction }}<SiteIcon name="arrow-right" /></NuxtLink>
        </div>
        <div class="side signed">
          <h2>{{ copy.member.signedTitle }}</h2>
          <ul><li v-for="item in copy.member.signed" :key="item"><SiteIcon name="check" />{{ item }}</li></ul>
          <SiteStartButton />
        </div>
      </div>
      <p class="small">{{ copy.member.notice }}</p>
    </section>
    <CatalogView kind="pricing" :state="facet.state" :empty="catalogEmpty" :updated-at="facet.updatedAt" :plans="plans" :channels="[]" @retry="load" />
  </div>
</template>
<style scoped>
.page { display: grid; gap: 28px; }
.compare { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
.side { display: grid; align-content: start; justify-items: start; gap: 12px; padding: 28px; border-radius: 20px; background: var(--site-soft); }
.signed { background: var(--site-tint); }
.signed .btn-soft { background: var(--site-card); }
h2 { margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
li { display: flex; align-items: center; gap: 8px; }
li .icon { color: var(--site-green); }
:root[data-theme="high-contrast"] .side { box-shadow: inset 0 0 0 1px var(--site-line); }
@media (max-width: 767px) { .page { gap: 20px; } .compare { grid-template-columns: minmax(0, 1fr); gap: 12px; } .side { padding: 20px; } h2 { font-size: 18px; line-height: 28px; } }
</style>
