<script setup lang="ts">
/** The planet of a feature (theme/spots.ts). It only decorates: the words beside it say what it is. */
import { computed } from 'vue'
import { drawSpot, type SpotName } from '../theme/spots'

const props = withDefaults(defineProps<{ name: SpotName; size?: number; live?: boolean; bare?: boolean }>(), { size: 72, live: false, bare: false })
const svg = computed(() => drawSpot(props.name, props.bare))
const box = computed(() => ({ width: `${props.size}px`, height: `${Math.round(props.size * 104 / 112)}px` }))
</script>

<template>
  <view class="star-art" :class="{ 'star-art--live': live }" :style="box" aria-hidden="true">
    <view class="star-art__body" v-html="svg"></view>
    <view v-if="live" class="star-art__orbit"><view class="star-art__moon"></view></view>
  </view>
</template>
