<script setup lang="ts">
/** Answer buttons shared by the trial and course samples. A wrong choice can be changed at once. */
const props = defineProps<{ options: readonly string[]; answer: number; label: string; optionLang?: string }>();
const choice = defineModel<number | null>({ required: true });
const group = ref<HTMLElement>();
const solved = computed(() => choice.value === props.answer);
function state(index: number) {
  if (choice.value !== index) return undefined;
  return index === props.answer ? "right" : "wrong";
}
function focusFirst() { group.value?.querySelector("button")?.focus(); }
defineExpose({ focusFirst });
</script>
<template>
  <div ref="group" class="options" role="group" :aria-label="label">
    <button
      v-for="(option, index) in options"
      :key="option"
      type="button"
      :lang="optionLang"
      :data-state="state(index)"
      :aria-pressed="choice === index"
      :aria-disabled="solved && choice !== index ? true : undefined"
      @click="solved || (choice = index)"
    ><SiteIcon v-if="state(index)" :name="state(index) === 'right' ? 'circle-check' : 'retry'" :size="18" />{{ option }}</button>
  </div>
</template>
<style scoped>
.options { display: flex; gap: 12px; }
button { display: flex; flex: 1 1 0; align-items: center; justify-content: center; gap: 8px; min-width: 0; min-height: 52px; padding: 12px 8px; border-radius: 14px; background: var(--site-control); box-shadow: inset 0 0 0 1px var(--site-control-line); color: var(--site-ink); font-size: 18px; line-height: 26px; font-weight: 700; }
button:not(:lang(en)) { font-size: 16px; }
button:hover:not([aria-disabled], [data-state]) { background: var(--site-tint); box-shadow: inset 0 0 0 1px var(--site-brand); }
button[aria-disabled] { cursor: default; }
button[data-state="right"] { background: var(--site-green-soft); box-shadow: inset 0 0 0 2px var(--site-green); color: var(--site-green); }
button[data-state="wrong"] { background: var(--site-amber-soft); box-shadow: inset 0 0 0 2px var(--site-amber); color: var(--site-amber); }
@media (max-width: 767px) { .options { gap: 8px; } button { gap: 4px; padding-inline: 4px; font-size: 16px; } }
</style>
