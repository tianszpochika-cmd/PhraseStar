<script setup lang="ts">
const props = defineProps<{ open: boolean; title: string }>();
const emit = defineEmits<{ close: [] }>();
const copy = useSiteCopy();
const titleId = useId();
const element = ref<HTMLDialogElement>();
let opener: HTMLElement | null = null;
watch(() => props.open, async (open) => {
  await nextTick();
  if (open) {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!element.value?.open) element.value?.showModal();
  } else if (element.value?.open) element.value.close();
});
function closed() {
  emit("close");
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}
function onBackdrop(event: MouseEvent) {
  const dialog = element.value;
  if (!dialog || event.target !== dialog) return;
  const box = dialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
}
onBeforeUnmount(() => { if (element.value?.open) element.value.close(); });
</script>
<template>
  <dialog ref="element" class="modal" :aria-labelledby="titleId" @close="closed" @click="onBackdrop">
    <div class="modal-head">
      <h2 :id="titleId">{{ title }}</h2>
      <button type="button" :aria-label="copy.appearance.close" @click="element?.close()"><SiteIcon name="close" :size="20" /></button>
    </div>
    <slot />
  </dialog>
</template>
<style scoped>
.modal { width: min(400px, calc(100% - 40px)); padding: 24px; border: 0; border-radius: 20px; background: var(--site-card); color: var(--site-text); }
.modal::backdrop { background: var(--site-scrim); }
.modal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.modal-head h2 { margin: 0; color: var(--site-ink); font-size: 20px; line-height: 30px; }
.modal-head button { display: grid; place-items: center; width: 44px; height: 44px; margin: -7px -10px -7px 0; border-radius: 12px; color: var(--site-muted); }
</style>
