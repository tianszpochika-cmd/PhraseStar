<script setup lang="ts">
import { fillCopy } from "@englishflow/i18n/official-site";
import { parseDailyMinutes, type DailyMinutes } from "~/utils/directions";
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
const route = useRoute();
const router = useRouter();
const { registerLink, authLink } = useOfficialSiteLinks();
const minutes = computed<DailyMinutes>({
  get: () => parseDailyMinutes(route.query.dailyMinutes) ?? 15,
  set: (value) => { void router.replace({ path: "/start", query: { ...route.query, dailyMinutes: String(value) } }); },
});
const plan = computed(() => copy.value.start.plans[minutes.value]);
function handoff(href: string) {
  const url = new URL(href);
  url.searchParams.set("dailyMinutes", String(minutes.value));
  return url.toString();
}
useOfficialSeo({ title: copy.value.start.seoTitle, description: copy.value.start.seoDescription, path: "/start" });
</script>
<template>
  <div>
    <section class="wrap choose">
      <div class="form">
        <PageTitle :title="copy.start.title" :lead="copy.start.lead" />
        <MinutesPicker v-model="minutes" />
        <div class="actions">
          <NuxtLink class="btn" :to="handoff(registerLink())" external data-register-entry>{{ fillCopy(copy.start.register, { n: minutes }) }}<SiteIcon name="arrow-right" /></NuxtLink>
          <NuxtLink class="link" :to="handoff(authLink())" external>{{ copy.start.login }}<SiteIcon name="arrow-right" /></NuxtLink>
        </div>
      </div>
      <section class="day" aria-live="polite">
        <h2>{{ fillCopy(copy.start.planTitle, { n: minutes }) }}</h2>
        <div class="bar" aria-hidden="true"><span v-for="(task, index) in plan" :key="task.title" :data-kind="index" :style="{ flexGrow: task.minutes }" /></div>
        <ul>
          <li v-for="(task, index) in plan" :key="task.title" :data-kind="index">
            <div><h3>{{ task.title }}</h3><p>{{ task.note }}</p></div>
            <strong>{{ fillCopy(copy.start.minutes, { n: task.minutes }) }}</strong>
          </li>
        </ul>
        <p class="small">{{ copy.start.planNote }}</p>
      </section>
    </section>
    <section class="wrap next"><PointList :points="copy.start.points" /></section>
  </div>
</template>
<style scoped>
.choose { display: flex; align-items: center; justify-content: space-between; gap: 64px; padding: 48px 0 40px; }
.form { display: grid; flex: 0 1 540px; justify-items: start; gap: 18px; }
.actions { display: flex; align-items: center; gap: 20px; }
.day { display: grid; flex: 0 1 676px; gap: 14px; min-width: 0; padding: 28px; border-radius: 20px; background: var(--site-soft); }
.day h2 { margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
.bar { display: flex; gap: 3px; height: 10px; border-radius: 5px; overflow: hidden; }
.bar span { flex-basis: 0; background: var(--site-green); }
.bar span[data-kind="1"] { background: var(--site-brand); }
.day ul { margin: 0; padding: 0; list-style: none; }
.day li { --tone: var(--site-green); display: flex; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--site-line); }
.day li[data-kind="1"] { --tone: var(--site-brand); }
.day li::before { content: ""; flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--tone); }
.day li div { flex: 1; min-width: 0; }
.day h3 { margin: 0; color: var(--site-ink); font-size: 16px; line-height: 28px; }
.day li p { color: var(--site-muted); font-size: 14px; line-height: 22px; }
.day strong { color: var(--tone); white-space: nowrap; }
.next { padding-bottom: 48px; }
:root[data-theme="high-contrast"] .day { box-shadow: inset 0 0 0 1px var(--site-line); }
@media (max-width: 1100px) and (min-width: 768px) { .choose { gap: 32px; } .actions { flex-wrap: wrap; gap: 4px 20px; } }
@media (max-width: 767px) {
  .choose { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; padding: 28px 0 32px; }
  .form { gap: 14px; }
  .form :deep(.minutes) { width: 100%; }
  .actions { display: grid; gap: 4px; }
  .day { padding: 20px; }
  .day h2 { font-size: 18px; line-height: 28px; }
  .day h3 { line-height: 27px; }
  .next { padding-bottom: 32px; }
}
</style>
