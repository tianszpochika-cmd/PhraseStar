<script setup lang="ts">
/** The floating message at the top of a page. Tap it or push it up to put it away. */
import { computed, ref } from 'vue'
import { clearNotice, notice } from '../platform/notice'
import { onPageHide, onPageShow } from '../platform/page-show'
import AppIcon from './AppIcon.vue'

const visible = ref(true)
onPageShow(() => { visible.value = true })
onPageHide(() => { visible.value = false })
const shown = computed(() => (visible.value ? notice.value : null))
const icon = computed(() => (shown.value?.tone === 'good' ? 'check' : shown.value?.tone === 'bad' ? 'alert' : 'bell'))
let from = 0
const y = (event: unknown): number => {
  const { changedTouches } = event as { changedTouches?: ArrayLike<{ clientY?: number; pageY?: number }> }
  return changedTouches?.[0]?.clientY ?? changedTouches?.[0]?.pageY ?? 0
}
function start(event: unknown): void { from = y(event) }
function end(event: unknown): void { if (from - y(event) > 16) clearNotice() }
</script>

<template>
  <view
    v-if="shown" :key="shown.id" class="top-notice" :class="`top-notice--${shown.tone}`" :role="shown.tone === 'bad' ? 'alert' : 'status'" aria-live="polite" data-notice
    @click="clearNotice" @touchstart="start" @touchend="end"
  >
    <view class="top-notice__mark" aria-hidden="true"><AppIcon :name="icon" :size="18" /></view>
    <text class="top-notice__text">{{ shown.text }}</text>
  </view>
</template>

<style scoped>
.top-notice {
  position: fixed; z-index: 1200; top: calc(var(--ios-top) + 6px); right: 14px; left: 14px; display: flex; align-items: center; box-sizing: border-box; max-width: 460px; min-height: 52px; margin: 0 auto; padding: 9px 16px 9px 10px; gap: 10px; border-radius: 26px;
  background: var(--ios-toast); box-shadow: var(--ios-float); color: var(--yx-text-primary); -webkit-backdrop-filter: var(--ios-material); backdrop-filter: var(--ios-material); animation: top-notice-in .42s cubic-bezier(.2, 1.15, .35, 1) both;
}
.top-notice__mark { display: flex; flex: 0 0 34px; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 50%; background: var(--ios-violet-soft, var(--yx-surface-soft)); color: var(--ios-violet, var(--yx-text-primary)); }
.top-notice--good .top-notice__mark { background: var(--ios-green-soft, var(--yx-surface-soft)); color: var(--ios-green, var(--yx-text-primary)); }
.top-notice--bad .top-notice__mark { background: var(--yx-danger-soft); color: var(--yx-danger); }
.top-notice__text { flex: 1 1 auto; min-width: 0; color: inherit; font-size: 15px; line-height: 21px; font-weight: 550; text-align: left; overflow-wrap: anywhere; }
@keyframes top-notice-in { from { transform: translateY(calc(-100% - var(--ios-top) - 12px)); } }
:global(:root[data-theme="high-contrast"] .top-notice) { border: 2px solid var(--yx-border); }
@media (prefers-reduced-motion: reduce) { .top-notice { animation: none; } }
</style>
