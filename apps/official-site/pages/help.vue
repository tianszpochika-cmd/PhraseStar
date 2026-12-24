<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";
const copy = useSiteCopy();
const { authLink } = useOfficialSiteLinks();
const questions = ["trial", "app", "member", "devices", "account"] as const;
type FaqId = (typeof questions)[number];
const firstQuestion: Readonly<Record<string, FaqId>> = { trial: "trial", devices: "app", member: "member", account: "account" };
const open = ref<FaqId | null>("trial");
const group = ref("trial");
const list = ref<HTMLElement>();
async function choose(id: string) {
  const question = firstQuestion[id] ?? "trial";
  group.value = id;
  open.value = question;
  await nextTick();
  list.value?.querySelector<HTMLButtonElement>(`[data-faq="${question}"]`)?.focus();
}
watch(open, (id) => {
  if (id) group.value = id === "app" ? "devices" : id;
});
useOfficialSeo({ title: copy.value.help.seoTitle, description: copy.value.help.seoDescription, path: "/help" });
</script>
<template>
  <section class="wrap page">
    <PageTitle :title="copy.help.title" />
    <div class="body">
      <nav class="side-nav" :aria-label="copy.help.topics">
        <button v-for="item in copy.help.groups" :key="item.id" type="button" :aria-current="group === item.id ? 'true' : undefined" @click="choose(item.id)">{{ item.label }}</button>
      </nav>
      <div ref="list">
        <FaqList v-model:open="open" :ids="questions" />
        <div id="contact" class="contact">
          <p>{{ copy.help.contact }}</p>
          <NuxtLink :to="authLink('/support')" external class="link">{{ copy.help.contactAction }}<SiteIcon name="arrow-right" /></NuxtLink>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.page { display: grid; gap: 24px; }
.body { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 56px; }
.contact { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 20px; color: var(--site-muted); }
@media (max-width: 1100px) and (min-width: 768px) { .body { grid-template-columns: 150px minmax(0, 1fr); gap: 32px; } }
@media (max-width: 767px) {
  .page { gap: 16px; }
  .body { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .side-nav { display: flex; gap: 6px; }
  .side-nav button { min-height: 44px; border-radius: 999px; }
  .contact { display: grid; justify-items: start; gap: 4px; margin-top: 16px; }
}
</style>
