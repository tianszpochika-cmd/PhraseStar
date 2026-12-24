<script setup lang="ts">
const copy = useSiteCopy();
const tones = ["amber", "violet", "green"] as const;
</script>
<template>
  <section class="review">
    <div class="wrap">
      <h2><span>{{ copy.review.titleFirst }}</span><span>{{ copy.review.titleSecond }}</span></h2>
      <p class="lead">{{ copy.review.lead }}</p>
      <ul>
        <li v-for="(item, index) in copy.review.items" :key="item.label">
          <strong :data-tone="tones[index]">{{ item.label }}</strong>
          <p class="example" lang="en">{{ item.example }}</p>
          <p>{{ item.note }}</p>
        </li>
      </ul>
    </div>
  </section>
</template>
<style scoped>
.review { padding: 56px 0; background: var(--site-night); color: var(--site-night-ink); }
h2 { margin: 0; font-size: 32px; line-height: 44px; }
h2 span { display: inline-block; }
.lead { margin-top: 8px; color: var(--site-night-muted); }
ul { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 32px; margin: 32px 0 0; padding: 0; list-style: none; }
li { padding-top: 18px; border-top: 1px solid var(--site-night-line); }
strong { display: block; line-height: 28px; }
strong[data-tone="amber"] { color: var(--site-night-amber); }
strong[data-tone="violet"] { color: var(--site-night-violet); }
strong[data-tone="green"] { color: var(--site-night-green); }
li p { margin-top: 4px; color: var(--site-night-note); }
li .example { color: var(--site-night-ink); font-size: 20px; line-height: 30px; font-weight: 700; }
@media (max-width: 767px) {
  .review { padding: 40px 0; }
  h2 { font-size: 24px; line-height: 34px; }
  h2 span { display: block; }
  ul { grid-template-columns: 1fr; gap: 0; margin-top: 20px; }
  li { padding: 16px 0; }
  li .example { font-size: 18px; line-height: 28px; }
}
</style>
