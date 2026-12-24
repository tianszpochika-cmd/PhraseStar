<script setup lang="ts">
import { getPublicStateMeta } from "~/utils/public-state.mjs";
/** Reading state of published facts. Never presents a failed read as an empty catalogue. */
const props = withDefaults(defineProps<{ state?: string; title?: string; message?: string; onRetry?: () => unknown }>(), { state: "error" });
const copy = useSiteCopy();
const root = ref<HTMLElement>();
const busy = ref(false);
const shown = computed(() => busy.value ? "loading" : props.state);
const meta = computed(() => getPublicStateMeta(shown.value));
const text = computed(() => {
  if (shown.value === "loading") return { title: copy.value.state.loading, message: "" };
  if (props.state === "permission") return { title: copy.value.state.permissionTitle, message: copy.value.state.permissionNote };
  if (props.state === "maintenance") return { title: copy.value.state.maintenanceTitle, message: copy.value.state.maintenanceNote };
  return { title: props.title ?? "", message: props.message ?? "" };
});
const canRetry = computed(() => Boolean(props.onRetry) && !["empty", "loading"].includes(shown.value));
/** The button goes away while reading, so focus moves to the surrounding region first. */
async function retry() {
  root.value?.closest<HTMLElement>("[tabindex='-1']")?.focus({ preventScroll: true });
  busy.value = true;
  try { await props.onRetry?.(); } finally { busy.value = false; }
}
</script>
<template>
  <div ref="root" class="status" :data-state="shown" :role="meta.role" aria-live="polite">
    <SiteIcon name="info" :size="20" />
    <p><strong v-if="text.title">{{ text.title }}</strong> <span v-if="text.message">{{ text.message }}</span></p>
    <button v-if="canRetry" type="button" class="link" @click="retry">{{ copy.state.retry }}<SiteIcon name="retry" /></button>
  </div>
</template>
<style scoped>
.status { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; min-height: 60px; padding: 8px 20px; border-radius: 16px; background: var(--site-soft); color: var(--site-muted); }
.status > .icon { flex: none; color: var(--site-brand); }
p { flex: 1 1 220px; color: inherit; }
strong { color: var(--site-ink); }
:root[data-theme="high-contrast"] .status { border: 1px solid var(--site-line); }
</style>
