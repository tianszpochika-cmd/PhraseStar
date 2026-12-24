<script setup lang="ts">
import { siteIcons, type SiteIconName } from "~/utils/site-icons";
const props = withDefaults(defineProps<{ name: SiteIconName; size?: number }>(), { size: 16 });
// The design draws arrows and chevrons edge to edge, so they use a tighter crop than Lucide's 24 px box.
const viewBox = computed(() => props.name.startsWith("arrow") ? "3.5 3.5 17 17" : props.name.startsWith("chevron") ? "5 5 14 14" : "1 1 22 22");
</script>
<template>
  <svg class="icon" :viewBox="viewBox" :width="size" :height="size" aria-hidden="true" v-html="siteIcons[name]" />
</template>
