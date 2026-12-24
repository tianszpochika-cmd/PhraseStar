<script setup lang="ts">
import { fillCopy } from "@englishflow/i18n/official-site";
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
const { publicLink } = useOfficialSiteLinks();
const { loadState, load, getFacet } = usePublicProjection("announcements");
const facet = computed(() => getFacet("announcements"));
const readable = computed(() => ["ready", "recovery"].includes(facet.value.state));
const announcements = computed(() => readable.value ? loadState.value.projection.announcements : []);
useOfficialSeo({ title: copy.value.announcements.seoTitle, description: copy.value.announcements.lead, path: "/announcements" });
</script>
<template>
  <section class="wrap page">
    <PageTitle :title="copy.announcements.title" :lead="copy.announcements.lead" />
    <template v-if="announcements.length">
      <p v-if="facet.state === 'recovery'" role="status">{{ copy.state.recovery }}</p>
      <ul>
        <li v-for="item in announcements" :key="item.id">
          <time v-if="item.publishedAt" class="small" :datetime="item.publishedAt">{{ item.publishedAt.slice(0, 10) }}</time>
          <h2>{{ item.title }}</h2>
          <p>{{ item.summary }}</p>
          <a v-if="publicLink(item.href)" class="link" :href="publicLink(item.href)!">{{ copy.announcements.read }}<SiteIcon name="arrow-right" /></a>
        </li>
      </ul>
      <p v-if="facet.updatedAt" class="small">{{ fillCopy(copy.state.updated, { time: facet.updatedAt.slice(0, 10) }) }}</p>
    </template>
    <div v-else-if="['ready', 'empty'].includes(facet.state)" class="empty" role="status">
      <h2>{{ copy.announcements.emptyTitle }}</h2>
      <p>{{ copy.announcements.emptyNote }}</p>
      <div>
        <NuxtLink to="/courses" class="btn btn-soft">{{ copy.announcements.courses }}<SiteIcon name="arrow-right" /></NuxtLink>
        <NuxtLink to="/help" class="link">{{ copy.announcements.faq }}<SiteIcon name="arrow-right" /></NuxtLink>
      </div>
    </div>
    <PublicStatus v-else :state="facet.state" :title="copy.announcements.errorTitle" :message="copy.announcements.errorNote" @retry="load" />
  </section>
</template>
<style scoped>
.page { display: grid; gap: 28px; }
h2 { margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
ul { margin: 0; padding: 0; list-style: none; }
li { padding: 16px 0; border-top: 1px solid var(--site-line); overflow-wrap: anywhere; }
li p { color: var(--site-muted); }
.empty { display: grid; justify-items: start; gap: 12px; padding: 40px; border-radius: 20px; background: var(--site-soft); }
.empty p { color: var(--site-muted); }
.empty div { display: flex; align-items: center; gap: 20px; }
:root[data-theme="high-contrast"] .empty { box-shadow: inset 0 0 0 1px var(--site-line); }
@media (max-width: 767px) { .page { gap: 20px; } .empty { padding: 24px; } h2 { font-size: 18px; line-height: 28px; } }
</style>
