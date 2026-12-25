<script setup lang="ts">
import { ref } from 'vue'
import { haptic } from '../platform/touch'

/** A row that slides left to show one action. The row itself must keep a button for the same action, so this one is hidden from screen readers. The scroll view does the moving, so it follows the finger natively. */
const props = defineProps<{ action: string; tone?: 'danger' | 'accent'; disabled?: boolean }>()
const emit = defineEmits<{ run: [] }>()
const offset = ref(0)
let live = 0

function moved(event: { detail?: { scrollLeft?: number } }): void { live = event.detail?.scrollLeft ?? 0 }
function run(): void {
  if (props.disabled) return
  haptic('medium')
  // The view only reacts when the bound value changes, so start from where the finger left it.
  offset.value = live
  void Promise.resolve().then(() => { offset.value = 0 })
  emit('run')
}
</script>

<template>
  <scroll-view v-if="!disabled" class="swipe-row" scroll-x :show-scrollbar="false" :scroll-left="offset" scroll-with-animation @scroll="moved" @touchstart.stop @touchend.stop>
    <view class="swipe-row__track">
      <view class="swipe-row__content"><slot /></view>
      <button type="button" tabindex="-1" aria-hidden="true" class="swipe-row__action" :class="`swipe-row__action--${tone ?? 'accent'}`" @click="run">{{ action }}</button>
    </view>
  </scroll-view>
  <view v-else class="swipe-row"><slot /></view>
</template>

<style scoped>
.swipe-row { width: 100%; }
.swipe-row :deep(.uni-scroll-view) { scroll-snap-type: x mandatory; scrollbar-width: none; overscroll-behavior-x: contain; }
.swipe-row :deep(.uni-scroll-view::-webkit-scrollbar) { display: none; }
.swipe-row__track { display: flex; align-items: stretch; width: 100%; }
.swipe-row__content { flex: 0 0 100%; min-width: 0; scroll-snap-align: start; }
.swipe-row .swipe-row__action.swipe-row__action {
  display: flex; flex: 0 0 96px; align-items: center; justify-content: center; margin: 0; padding: 0 10px; border: 0; border-radius: 0; color: #fff; font-size: 15px; line-height: 20px; font-weight: 650; text-align: center; scroll-snap-align: end;
}
.swipe-row .swipe-row__action--accent { background: var(--ios-accent-fill); color: var(--ios-on-accent); }
.swipe-row .swipe-row__action--danger { background: #d8344a; }
</style>
