<script setup lang="ts">
import { fillCopy } from "@englishflow/i18n/official-site";
import type { PublicDownloadProjection, PublicPricingProjection, PublicProjectionLoadState } from "~/utils/public-projection";

/** Published plans or client channels, read only. The page itself already explains the empty state,
 * so nothing is added while the catalogue is empty or still loading, unless the visitor asked again. */
const props = defineProps<{
  kind: "pricing" | "download";
  state: PublicProjectionLoadState;
  empty: boolean;
  updatedAt: string | null;
  plans: readonly PublicPricingProjection[];
  channels: readonly PublicDownloadProjection[];
  onRetry?: () => unknown;
}>();
const copy = useSiteCopy();
const hasCatalog = computed(() => props.state === "ready" && !props.empty);
const asked = ref(false);
const displayState = computed(() => props.empty ? "empty" : props.state);
const visible = computed(() => asked.value || hasCatalog.value || (!props.empty && props.state !== "loading"));
const text = computed(() => props.kind === "pricing"
  ? { title: copy.value.member.publishedTitle, lead: copy.value.member.publishedLead, error: copy.value.member.errorTitle, none: copy.value.member.title }
  : { title: copy.value.devices.channelsTitle, lead: "", error: copy.value.devices.errorTitle, none: copy.value.devices.emptyTitle });
const statusTitle = computed(() => displayState.value === "empty" ? text.value.none : props.state === "recovery" ? copy.value.state.recovery : text.value.error);
function retry() {
  asked.value = true;
  return props.onRetry?.();
}
</script>
<template>
  <section v-if="visible" class="catalog wrap" tabindex="-1" :aria-label="text.title">
    <template v-if="hasCatalog">
      <div class="section-title"><h2>{{ text.title }}</h2><p v-if="text.lead">{{ text.lead }}</p></div>
      <ul data-public-catalog>
        <li v-for="item in plans" :key="item.id">
          <h3>{{ item.name }}</h3>
          <p v-if="item.price">{{ item.price }} {{ item.unit }}</p>
          <p v-if="item.description">{{ item.description }}</p>
          <p v-for="entitlement in item.entitlements" :key="entitlement.id">{{ entitlement.name }}</p>
        </li>
        <li v-for="item in channels" :key="item.id"><h3>{{ item.name }}</h3><p>{{ [item.platform, item.description].filter(Boolean).join(" · ") }}</p></li>
      </ul>
    </template>
    <template v-else>
      <PublicStatus :state="displayState" :title="statusTitle" @retry="retry" />
      <p v-if="state === 'recovery' && updatedAt" class="small">{{ fillCopy(copy.state.updated, { time: updatedAt.slice(0, 10) }) }}</p>
    </template>
  </section>
</template>
<style scoped>
.catalog { padding: 0 0 56px; }
ul { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 32px; margin: 16px 0 0; padding: 0; list-style: none; }
li { min-width: 0; padding: 16px 0; border-top: 1px solid var(--site-line); overflow-wrap: anywhere; }
h3 { margin: 0; color: var(--site-ink); font-size: 18px; line-height: 28px; }
li p { color: var(--site-muted); }
@media (max-width: 767px) { .catalog { padding-bottom: 40px; } ul { grid-template-columns: minmax(0, 1fr); } }
</style>
