<script setup lang="ts">
withDefaults(defineProps<{ title: string; lead: string; page?: boolean }>(), { page: false });
const copy = useSiteCopy();
const images = ["word", "review", "feedback", "recap"] as const;
const strip = ref<HTMLOListElement>();
const step = ref(0);
const end = ref(false);

function syncPosition() {
  const list = strip.value;
  if (!list) return;
  const first = list.children[0];
  const second = list.children[1];
  if (!first || !second) return;
  const stride = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
  end.value = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
  step.value = end.value ? images.length - 1 : Math.max(0, Math.round(list.scrollLeft / stride));
}
function move(direction: number) {
  const list = strip.value;
  if (!list || (direction < 0 ? list.scrollLeft <= 0 : end.value)) return;
  const left = list.getBoundingClientRect().left + parseFloat(getComputedStyle(list).paddingLeft);
  const steps = Array.from(list.children);
  const target = direction < 0
    ? steps.reverse().find(item => item.getBoundingClientRect().left < left - 1)
    : steps.find(item => item.getBoundingClientRect().left > left + 1);
  if (target) list.scrollBy({ left: target.getBoundingClientRect().left - left });
}
let observer: ResizeObserver | undefined;
onMounted(() => {
  if (!strip.value) return;
  observer = new ResizeObserver(syncPosition);
  observer.observe(strip.value);
  syncPosition();
});
onBeforeUnmount(() => observer?.disconnect());
</script>
<template>
  <section class="steps" :class="{ page }">
    <div class="wrap">
      <PageTitle v-if="page" :title="title" :lead="lead" />
      <div v-else class="section-title"><h2>{{ title }}</h2><p>{{ lead }}</p></div>
      <ol ref="strip" tabindex="0" :aria-label="copy.steps.region" @scroll.passive="syncPosition">
        <li v-for="(step, index) in copy.steps.items" :key="step.title">
          <img :src="`/product/${images[index]}.webp`" :alt="step.alt" width="740" height="696" :loading="page ? 'eager' : 'lazy'" />
          <h3>{{ step.title }}</h3>
          <p>{{ step.note }}</p>
        </li>
      </ol>
      <div class="step-nav">
        <button type="button" :aria-disabled="step === 0" @click="move(-1)">
          <SiteIcon name="arrow-left" :size="18" />{{ copy.steps.previous }}
        </button>
        <span role="status" aria-atomic="true">{{ step + 1 }} / {{ images.length }}</span>
        <button type="button" :aria-disabled="end" @click="move(1)">
          {{ copy.steps.next }}<SiteIcon name="arrow-right" :size="18" />
        </button>
      </div>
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
.step-nav { display: none; }
@media (max-width: 1100px) and (min-width: 768px) { ol { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 767px) {
  .steps { padding: 40px 0; }
  .steps.page { padding-top: 28px; }
  ol { grid-template-columns: repeat(4, 244px); gap: 14px; margin: 20px calc(var(--site-gutter) * -1) 0; padding: 0 var(--site-gutter); overflow-x: auto; scroll-snap-type: x proximity; scroll-padding-inline: var(--site-gutter); scrollbar-width: none; }
  ol::-webkit-scrollbar { display: none; }
  li { scroll-snap-align: start; }
  .step-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: var(--site-step-gap);
    color: var(--site-muted);
    font-variant-numeric: tabular-nums;
  }
  .step-nav button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--site-step-gap) / 2);
    min-height: var(--site-step-target);
    padding-inline: var(--site-step-gap);
    border: 1px solid var(--site-control-line);
    border-radius: var(--site-step-target);
    color: var(--site-brand);
    background: var(--site-tint);
  }
  .step-nav button[aria-disabled="true"] { background: var(--site-page); color: var(--site-muted); cursor: default; }
  h3 { font-size: 18px; line-height: 28px; }
}
@media (max-width: 767px) and (prefers-reduced-motion: no-preference) {
  ol { scroll-behavior: smooth; }
}
</style>
