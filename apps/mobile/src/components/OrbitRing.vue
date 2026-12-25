<script setup lang="ts">
/** How far along something is, drawn as an orbit around its planet. The same numbers are in words beside it. */
import { computed } from 'vue'
import StarArt from './StarArt.vue'
import type { SpotName } from '../theme/spots'

const props = withDefaults(defineProps<{ name: SpotName; done: number; total: number; size?: number }>(), { size: 116 })
const share = computed(() => (props.total > 0 ? Math.min(1, Math.max(0, props.done / props.total)) : 0))
const svg = computed(() => '<svg viewBox="0 0 120 120" fill="none"><circle cx="60" cy="60" r="54" stroke="var(--ring-track)" stroke-width="6"/>'
  + (share.value > 0 ? `<circle class="orbit-ring__value" cx="60" cy="60" r="54" stroke="var(--ring-value)" stroke-width="6" stroke-linecap="round" pathLength="100" stroke-dasharray="${Math.round(share.value * 1000) / 10} 100" transform="rotate(-90 60 60)"/>` : '') + '</svg>')
</script>

<template>
  <view class="orbit-ring" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <view class="orbit-ring__line" v-html="svg"></view>
    <StarArt :name="name" :size="Math.round(size * .78)" live bare />
  </view>
</template>
