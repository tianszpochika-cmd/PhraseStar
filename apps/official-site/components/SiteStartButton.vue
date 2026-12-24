<script setup lang="ts">
import { preserveCampaignParams } from "~/utils/public-links.mjs";
import { resolvePublicThemeMode, resolvePublicUiLocale } from "~/utils/public-projection";

const props = withDefaults(defineProps<{ label?: string; minutes?: number; iconSize?: number }>(), { iconSize: 16 });
const copy = useSiteCopy();
const route = useRoute();
const startTarget = computed(() => ({
  path: "/start",
  query: {
    ...preserveCampaignParams(route.query),
    ...(props.minutes ? { dailyMinutes: String(props.minutes) } : {}),
    ...(route.query.locale !== undefined ? { locale: resolvePublicUiLocale(route.query.locale) } : {}),
    ...(route.query.theme !== undefined ? { theme: resolvePublicThemeMode(route.query.theme) } : {}),
  },
}));
</script>
<template>
  <NuxtLink :to="startTarget" data-start-entry class="btn">{{ label || copy.nav.start }}<SiteIcon name="arrow-right" :size="iconSize" /></NuxtLink>
</template>
