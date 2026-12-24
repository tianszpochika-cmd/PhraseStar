<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
const { getFacet } = usePublicProjection("home");
const preparing = computed(() => getFacet("courses").state === "empty");
useOfficialSeo({ title: copy.value.home.seoTitle, description: copy.value.home.seoDescription, path: "/" });
</script>
<template>
  <div>
    <section class="hero" aria-labelledby="hero-title">
      <svg class="orbit" viewBox="0 0 420 240" aria-hidden="true">
        <circle class="orb" cx="215" cy="112" r="105" />
        <ellipse class="ring" cx="215" cy="112" rx="185" ry="52" transform="rotate(-20 215 112)" />
        <path class="star" d="M25 60c2.4 9.2 5.8 12.6 15 15-9.2 2.4-12.6 5.8-15 15-2.4-9.2-5.8-12.6-15-15 9.2-2.4 12.6-5.8 15-15Z" />
        <path class="star small-star" d="M60 46c1.3 4.9 3.1 6.7 8 8-4.9 1.3-6.7 3.1-8 8-1.3-4.9-3.1-6.7-8-8 4.9-1.3 6.7-3.1 8-8Z" />
      </svg>
      <div class="wrap">
        <div class="copy">
          <h1 id="hero-title">{{ copy.home.titleFirst }}<br /><span>{{ copy.home.titleSecond }}</span></h1>
          <p class="lead"><span class="long">{{ copy.home.lead }}</span><span class="short">{{ copy.home.leadShort }}</span></p>
          <div class="actions">
            <SiteStartButton />
            <NuxtLink to="/method" class="link">{{ copy.home.how }}<SiteIcon name="arrow-right" /></NuxtLink>
          </div>
          <p class="small">{{ copy.home.audience }}</p>
        </div>
        <TrialCard class="trial" />
      </div>
    </section>
    <StepList :title="copy.steps.title" :lead="copy.steps.lead" />
    <ReviewBand />
    <section class="courses wrap">
      <div class="section-title">
        <h2>{{ copy.courses.homeTitle }}</h2>
        <p v-if="preparing">{{ copy.courses.preparing }}</p>
        <p v-else><span class="long">{{ copy.courses.homeLead }}</span><span class="short">{{ copy.courses.homeLeadShort }}</span></p>
      </div>
      <CourseGroup />
    </section>
    <DeviceBand />
    <section class="questions wrap">
      <div>
        <h2>{{ copy.faq.title }}</h2>
        <NuxtLink to="/help" class="link">{{ copy.faq.all }}<SiteIcon name="arrow-right" /></NuxtLink>
      </div>
      <FaqList :ids="['trial', 'app', 'member', 'devices', 'account']" />
    </section>
    <StartBand />
  </div>
</template>
<style scoped>
.hero { position: relative; overflow: hidden; background: var(--site-hero); }
.hero .wrap { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 48px; min-height: 460px; padding: 56px 0; }
.copy { flex: 0 1 540px; }
h1 { margin: 0; color: var(--site-ink); font-size: 56px; line-height: 72px; }
h1 span { color: var(--site-brand); }
.lead { margin-top: 20px; font-size: 18px; line-height: 30px; }
.actions { display: flex; align-items: center; gap: 24px; margin: 24px 0 20px; }
.trial { flex: 0 1 600px; margin-top: 70px; }
.orbit { position: absolute; top: 0; left: 50%; width: 420px; margin-left: 280px; }
.orb { fill: var(--site-orb); }
.ring { fill: none; stroke: var(--site-ring); stroke-width: 2; }
.star { fill: var(--site-brand); }
.small-star { fill: var(--site-ring); }
.short { display: none; }
.courses { display: grid; gap: 32px; padding: 64px 0; }
.questions { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 64px; padding: 56px 0; }
.questions h2 { margin: 0 0 4px; color: var(--site-ink); font-size: 32px; line-height: 44px; }
@media (max-width: 1100px) and (min-width: 768px) {
  .hero .wrap { gap: 32px; }
  h1 { font-size: 44px; line-height: 58px; }
  .trial { flex: 0 0 52%; }
  .orbit { left: auto; right: 0; margin: 0; }
  .questions { grid-template-columns: 180px minmax(0, 1fr); gap: 32px; }
}
@media (max-width: 767px) {
  .hero .wrap { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; align-items: start; gap: 24px; min-height: 0; padding: 32px 0; }
  h1 { font-size: 36px; line-height: 48px; }
  .lead { margin: 12px 0; font-size: 16px; line-height: 27px; }
  .actions, .long, .star { display: none; }
  .short { display: inline; }
  .trial { margin-top: 0; }
  .orbit { top: -6px; left: auto; right: -39px; width: 200px; height: 114px; margin: 0; }
  .courses { gap: 20px; padding: 40px 0; }
  .questions { grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 40px 0; }
  .questions h2 { margin: 0; font-size: 24px; line-height: 34px; }
  .questions .link { display: none; }
}
</style>
