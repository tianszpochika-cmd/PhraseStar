<script setup lang="ts">
/** Orbits and stars behind content. `page` puts them behind the top of the page, where content scrolls over them. */
import { drawSky } from '../theme/spots'

withDefaults(defineProps<{ tone?: 'violet' | 'blue' | 'green' | 'orange' | 'pink' | 'gold' | 'gray'; page?: boolean }>(), { tone: 'violet', page: false })
const svg = drawSky()
</script>

<template><view class="star-sky" :class="[`star-tone--${tone}`, { 'star-sky--page': page }]" aria-hidden="true" v-html="svg"></view></template>
