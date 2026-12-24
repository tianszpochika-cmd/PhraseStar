<script setup lang="ts">
type FaqId = "trial" | "app" | "member" | "devices" | "account";
const props = defineProps<{ ids: readonly FaqId[] }>();
const open = defineModel<FaqId | null>("open");
const copy = useSiteCopy();
const prefix = useId();
if (open.value === undefined) open.value = props.ids[0] ?? null;
</script>
<template>
  <div class="faq">
    <div v-for="id in ids" :key="id" class="item">
      <h3>
        <button :id="`${prefix}-${id}`" type="button" :data-faq="id" :aria-expanded="open === id" :aria-controls="`${prefix}-${id}-answer`" @click="open = open === id ? null : id">
          {{ copy.faq.items[id].question }}<SiteIcon name="chevron-down" :size="20" />
        </button>
      </h3>
      <p v-show="open === id" :id="`${prefix}-${id}-answer`">{{ copy.faq.items[id].answer }}</p>
    </div>
  </div>
</template>
<style scoped>
.item { border-bottom: 1px solid var(--site-line); }
h3 { margin: 0; font: inherit; }
button { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; padding: 14px 0; color: var(--site-ink); font-size: 18px; line-height: 28px; font-weight: 700; text-align: left; }
.icon { flex: none; color: var(--site-brand); }
button[aria-expanded="true"] { padding-bottom: 4px; }
button[aria-expanded="true"] .icon { transform: rotate(180deg); }
button:hover { color: var(--site-brand); }
.item p { padding-bottom: 14px; color: var(--site-muted); }
@media (max-width: 767px) { button { font-size: 16px; } }
</style>
