<script setup lang="ts">
/** Stars that fly out once, when something went right. */
const STARS = Array.from({ length: 12 }, (_, at) => ({ '--turn': `${at * 30 + (at % 2) * 11}deg`, '--far': `${54 + (at % 3) * 22}px`, '--late': `${(at % 4) * 35}ms`, '--big': String(at % 3 ? .7 : 1.15) }))
const COLORS = ['gold', 'violet', 'pink', 'blue', 'green'] as const
</script>

<template>
  <view class="star-burst" aria-hidden="true">
    <view v-for="(star, at) in STARS" :key="at" class="star-burst__one" :class="`star-tone--${COLORS[at % COLORS.length]}`" :style="star"></view>
  </view>
</template>
