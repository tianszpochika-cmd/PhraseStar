<script setup lang="ts">
/**
 * The shape of the page while it loads. The words are for screen readers; the blocks are what everyone sees.
 * It waits a moment before showing, so an answer that is already there does not flash a skeleton.
 */
withDefaults(defineProps<{ kind?: 'home' | 'list' | 'cards' | 'detail' | 'article' | 'form'; label: string; rows?: number }>(), { kind: 'list', rows: 4 })
</script>

<template>
  <view class="sk" :data-skeleton="kind" role="status" aria-live="polite" aria-busy="true">
    <text class="sk-label">{{ label }}</text>
    <view v-if="kind === 'home' || kind === 'detail'" class="sk-hero sk-pane" aria-hidden="true">
      <view class="sk-bar sk-bar--s"></view><view class="sk-bar sk-bar--l"></view><view class="sk-bar sk-bar--m"></view><view v-if="kind === 'home'" class="sk-pill"></view>
    </view>
    <view v-if="kind === 'article'" class="sk-pane sk-body" aria-hidden="true">
      <view class="sk-art"></view><view class="sk-bar sk-bar--m"></view><view v-for="n in 5" :key="n" class="sk-bar" :class="{ 'sk-bar--l': n % 3 === 0 }"></view><view class="sk-pill sk-pill--wide"></view>
    </view>
    <view v-else-if="kind === 'form'" class="sk-pane sk-body" aria-hidden="true">
      <template v-for="n in rows" :key="n"><view class="sk-bar sk-bar--s"></view><view class="sk-field"></view></template>
    </view>
    <template v-else-if="kind === 'cards'">
      <view v-for="n in rows" :key="n" class="sk-pane sk-body" aria-hidden="true"><view class="sk-bar sk-bar--m"></view><view class="sk-bar"></view><view class="sk-bar sk-bar--l"></view></view>
    </template>
    <view v-else class="sk-pane" aria-hidden="true">
      <view v-for="n in rows" :key="n" class="sk-row"><view class="sk-tile"></view><view class="sk-copy"><view class="sk-bar sk-bar--m"></view><view class="sk-bar sk-bar--s"></view></view></view>
    </view>
  </view>
</template>

<style scoped>
.sk { display: grid; gap: 16px; width: 100%; animation: sk-in .3s .12s both; }
.sk-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.sk-pane { overflow: hidden; box-sizing: border-box; border: 1px solid var(--ios-edge); border-radius: 24px; background: var(--ios-sheen), var(--ios-card); box-shadow: var(--ios-rim), var(--ios-shadow); }
.sk-hero { display: grid; align-content: center; gap: 14px; min-height: 196px; padding: 24px; }
.sk-body { display: grid; gap: 14px; padding: 22px 20px; }
.sk-row { display: flex; align-items: center; gap: 14px; min-height: 66px; padding: 0 16px; }
.sk-copy { display: grid; flex: 1 1 auto; gap: 8px; }
.sk-bar, .sk-tile, .sk-pill, .sk-field, .sk-art { position: relative; overflow: hidden; background: var(--ios-line); }
.sk-bar { width: 100%; height: 12px; border-radius: 12px; }
.sk-bar--s { width: 32%; height: 10px; }
.sk-bar--m { width: 58%; }
.sk-bar--l { width: 78%; }
.sk-hero > .sk-bar--l { height: 22px; }
.sk-tile { flex: 0 0 42px; height: 42px; border-radius: 14px; }
.sk-pill { width: 132px; height: 46px; border-radius: 46px; }
.sk-pill--wide { width: 100%; }
.sk-field { height: 48px; border-radius: 16px; }
.sk-art { height: 160px; border-radius: 20px; }
.sk-bar::after, .sk-tile::after, .sk-pill::after, .sk-field::after, .sk-art::after { content: ""; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 20%, var(--ios-edge) 50%, transparent 80%); opacity: .7; transform: translateX(-100%); animation: sk-shine 1.4s ease-in-out infinite; }
@keyframes sk-in { from { visibility: hidden; } }
@keyframes sk-shine { to { transform: translateX(100%); } }
[data-motion="reduced"] .sk *::after, [data-motion="off"] .sk *::after { display: none; }
:root[data-theme="high-contrast"] .sk-bar, :root[data-theme="high-contrast"] .sk-tile, :root[data-theme="high-contrast"] .sk-pill, :root[data-theme="high-contrast"] .sk-field, :root[data-theme="high-contrast"] .sk-art { border: 1px solid var(--yx-border); background: transparent; }
:root[data-theme="high-contrast"] .sk *::after { display: none; }
@media (prefers-reduced-motion: reduce) { .sk { animation: none; } .sk *::after { display: none; } }
</style>
