<script setup lang="ts">
import { fillCopy } from "@englishflow/i18n/official-site";
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
const { authLink } = useOfficialSiteLinks();
const { loadState, getFacet, load } = usePublicProjection("courses");
const facet = computed(() => getFacet("courses"));
const readable = computed(() => ["ready", "recovery"].includes(facet.value.state));
const publicCourses = computed(() => readable.value ? loadState.value.projection.courses : []);
const state = computed(() => facet.value.state === "ready" && !publicCourses.value.length ? "empty" : facet.value.state);
const updated = computed(() => facet.value.updatedAt ? fillCopy(copy.value.state.updated, { time: facet.value.updatedAt.slice(0, 10) }) : "");
useOfficialSeo({ title: copy.value.courses.seoTitle, description: copy.value.courses.seoDescription, path: "/courses" });
</script>
<template>
  <div>
    <section class="wrap list">
      <PageTitle :title="copy.courses.title" :lead="state === 'empty' ? copy.courses.preparing : copy.courses.lead" />
      <CourseGroup :level="2" />
      <PublicStatus v-if="state === 'empty'" state="empty" :title="copy.courses.emptyTitle" :message="copy.courses.emptyNote" />
      <PublicStatus v-else-if="!readable && state !== 'loading'" :state="state" :title="copy.courses.errorTitle" :message="copy.courses.errorNote" @retry="load" />
    </section>
    <section v-if="publicCourses.length" class="wrap published" aria-labelledby="published-courses-title">
      <div class="section-title">
        <h2 id="published-courses-title">{{ copy.courses.publishedTitle }}</h2>
        <p>{{ state === "recovery" ? copy.state.recovery : copy.courses.publishedNote }} {{ updated }}</p>
      </div>
      <ul>
        <li v-for="course in publicCourses" :key="course.id">
          <h3>{{ course.title }}</h3>
          <p v-if="course.level || course.description">{{ [course.level, course.description].filter(Boolean).join(" · ") }}</p>
        </li>
      </ul>
      <NuxtLink :to="authLink('/courses')" external class="link">{{ copy.courses.publishedAction }}<SiteIcon name="arrow-right" /></NuxtLink>
    </section>
    <GuideBar :title="copy.courses.guideTitle" :note="copy.courses.guideNote"><SiteStartButton :label="copy.courses.guideAction" /></GuideBar>
  </div>
</template>
<style scoped>
.list { display: grid; gap: 28px; padding: 48px 0 40px; }
.published { padding-bottom: 40px; }
.published ul { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 24px; margin: 16px 0 8px; padding: 0; list-style: none; }
.published li { min-width: 0; padding: 16px 0; border-top: 1px solid var(--site-line); overflow-wrap: anywhere; }
.published h3 { margin: 0; color: var(--site-ink); font-size: 18px; line-height: 28px; }
.published li p { color: var(--site-muted); }
@media (max-width: 767px) { .list { gap: 20px; padding: 28px 0 32px; } .published { padding-bottom: 32px; } .published ul { grid-template-columns: minmax(0, 1fr); } }
</style>
