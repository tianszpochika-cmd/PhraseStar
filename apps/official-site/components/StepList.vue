<script setup lang="ts">
withDefaults(defineProps<{ title: string; lead: string; page?: boolean }>(), { page: false });
const copy = useSiteCopy();
const images = ["word", "review", "feedback", "recap"] as const;
</script>
<template>
  <section class="steps" :class="{ page }">
    <div class="wrap">
      <PageTitle v-if="page" :title="title" :lead="lead" />
      <div v-else class="section-title"><h2>{{ title }}</h2><p>{{ lead }}</p></div>
      <ol tabindex="0" :aria-label="copy.steps.region">
        <li v-for="(step, index) in copy.steps.items" :key="step.title">
          <img :src="`/product/${images[index]}.webp`" :alt="step.alt" width="740" height="696" :loading="page ? 'eager' : 'lazy'" />
          <h3>{{ step.title }}</h3>
          <p>{{ step.note }}</p>
        </li>
      </ol>
    </div>
  </section>
</template>
<style scoped>
.steps { padding: 64px 0; }
.steps.page { padding-top: 48px; }
ol { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 32px; margin: 32px 0 0; padding: 0; list-style: none; }
img { display: block; width: 100%; height: auto; border: 1px solid var(--site-line); border-radius: 18px; }
h3 { margin: 14px 0 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
li p { margin-top: 2px; color: var(--site-muted); }
@media (max-width: 1100px) and (min-width: 768px) { ol { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 767px) {
  .steps { padding: 40px 0; }
  .steps.page { padding-top: 28px; }
  ol { grid-template-columns: repeat(4, 244px); gap: 14px; margin: 20px calc(var(--site-gutter) * -1) 0; padding: 0 var(--site-gutter); overflow-x: auto; scroll-snap-type: x proximity; scroll-padding-inline: var(--site-gutter); scrollbar-width: none; }
  ol::-webkit-scrollbar { display: none; }
  li { scroll-snap-align: start; }
  h3 { font-size: 18px; line-height: 28px; }
}
</style>
