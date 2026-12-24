<script setup lang="ts">
import { readyDirections, sampleDirections } from "~/utils/directions";
withDefaults(defineProps<{ level?: 2 | 3 }>(), { level: 3 });
const copy = useSiteCopy();
</script>
<template>
  <div class="group">
    <ul class="ready">
      <li v-for="item in readyDirections" :key="item.id">
        <NuxtLink :to="`/courses/${item.id}`" class="card" :data-tone="item.tone">
          <component :is="`h${level}`"><SiteIcon :name="item.icon" :size="24" />{{ copy.courses.cards[item.key].title }}</component>
          <p class="note">{{ copy.courses.cards[item.key].note }}</p>
          <p class="example" lang="en">{{ copy.courses.cards[item.key].example }}</p>
          <p lang="en">{{ copy.courses.cards[item.key].sentence }}</p>
        </NuxtLink>
      </li>
    </ul>
    <ul class="samples">
      <li v-for="item in sampleDirections" :key="item.id">
        <NuxtLink :to="`/courses/${item.id}`" class="row" :data-tone="item.tone">
          <SiteIcon :name="item.icon" :size="22" class="mark" />
          <span class="name"><component :is="`h${level}`">{{ copy.courses.cards[item.key].title }}</component><small>{{ copy.courses.cards[item.key].note }}</small></span>
          <span class="tag">{{ copy.courses.sample }}</span>
          <SiteIcon name="chevron-right" :size="18" class="chevron" />
        </NuxtLink>
      </li>
    </ul>
  </div>
</template>
<style scoped>
.group { display: grid; gap: 24px; }
ul { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; margin: 0; padding: 0; list-style: none; }
.card { --tone: var(--site-brand); display: block; height: 100%; padding: 24px; border-radius: 20px; background: var(--site-tint); color: var(--site-text); }
.card[data-tone="green"] { --tone: var(--site-green); background: var(--site-green-soft); }
.card[data-tone="blue"] { --tone: var(--site-blue); background: var(--site-blue-soft); }
.card h2, .card h3 { display: flex; align-items: center; gap: 10px; margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
.card .icon { color: var(--tone); }
.note { margin-top: 6px; color: var(--site-muted); }
.example { margin: 18px 0 2px; color: var(--tone); font-size: 30px; line-height: 40px; font-weight: 700; }
.card:hover { box-shadow: inset 0 0 0 2px var(--tone); }
.row { --tone: var(--site-amber); display: flex; align-items: center; gap: 12px; padding: 17px 21px; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--site-line); }
.row[data-tone="rose"] { --tone: var(--site-rose); }
.row[data-tone="plum"] { --tone: var(--site-violet); }
.row:hover { box-shadow: inset 0 0 0 1px var(--tone); }
.mark { color: var(--tone); }
.name { display: grid; flex: 1; min-width: 0; }
.row h2, .row h3 { margin: 0; color: var(--site-ink); font-size: 16px; line-height: 28px; }
small, .tag { color: var(--site-muted); font-size: 14px; line-height: 22px; }
.tag { font-weight: 700; }
.chevron { color: var(--site-muted); }
:root[data-theme="high-contrast"] .card { box-shadow: inset 0 0 0 1px var(--site-line); }
@media (max-width: 1100px) and (min-width: 768px) { ul { gap: 16px; } .card { padding: 20px; } .example { font-size: 24px; line-height: 34px; } .row { padding-inline: 16px; } }
@media (max-width: 767px) {
  .group { gap: 12px; }
  ul { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .card { padding: 20px; }
  .card h2, .card h3 { font-size: 18px; line-height: 28px; }
  .example { margin-top: 14px; font-size: 26px; line-height: 36px; }
  .samples { gap: 0; }
  .row { padding: 14px 0; border-top: 1px solid var(--site-line); border-radius: 0; box-shadow: none; }
  .row:hover { box-shadow: none; }
  .row h2, .row h3 { line-height: 27px; }
}
</style>
