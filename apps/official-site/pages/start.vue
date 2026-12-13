<script setup lang="ts">
import { useOfficialSeo } from "~/utils/seo";

import { r5Text, trialCopy } from '@englishflow/i18n/r5'
const { t,locale,number } = useSiteText()
const words = computed(() => r5Text(locale.value))
const copyText = computed(() => trialCopy(locale.value))
const config = useRuntimeConfig();
const { registerLink, authLink } = useOfficialSiteLinks();
const deviceDialogOpen = ref(false);
const copyState = ref("");
const route = useRoute()
const picked = String(route.query.dailyMinutes ?? '')
const selectedDuration = useState('official:minutes', () => ['5','15','30','45'].includes(picked) ? Number(picked) : 15)
const router = useRouter()
function selectMinutes(value:number) {
  selectedDuration.value=value
  void router.replace({path:'/start',query:{...route.query,dailyMinutes:String(value)}})
}
watch(()=>route.query.dailyMinutes,value=>{
  if(typeof value==='string' && ['5','15','30','45'].includes(value))selectedDuration.value=Number(value)
},{immediate:true})
const breakdown = computed(() => {
  const n = selectedDuration.value
  return n === 5 ? [5,0,0] : n === 15 ? [0,5,10] : n === 30 ? [10,10,10] : [10,15,20]
})
function handoff(href: string) {
  const url = new URL(href)
  url.searchParams.set('dailyMinutes', String(selectedDuration.value))
  return url.toString()
}
const siteAddress = computed(() => `${String(config.public.siteUrl).replace(/\/$/, "")}/start?dailyMinutes=${selectedDuration.value}`);
const durations = [5, 15, 30, 45] as const;
const cards = [
  { key: "plan", href: "/method" },
  { key: "record", href: "/help" },
  { key: "review", href: "/method" },
] as const;
let copyAttempt = 0;

function openDeviceOptions() {
  copyAttempt += 1;
  copyState.value = "";
  deviceDialogOpen.value = true;
}
function closeDeviceOptions() {
  copyAttempt += 1;
  deviceDialogOpen.value = false;
}
function selectAddress(event: FocusEvent) {
  (event.target as HTMLInputElement).select();
}
async function copy() {
  const attempt = ++copyAttempt;
  copyState.value = "";
  try {
    await navigator.clipboard.writeText(siteAddress.value);
    if (deviceDialogOpen.value && attempt === copyAttempt) copyState.value = t("official.v1.experience.start.copySuccess");
  } catch {
    if (deviceDialogOpen.value && attempt === copyAttempt) copyState.value = t("official.v1.experience.start.copyFailure");
  }
}
useOfficialSeo({
  title: t("official.v1.experience.start.seoTitle"),
  description: t("official.v1.experience.start.seoDescription"),
  path: "/start",
});
</script>

<template>
  <div class="v1-start">
    <div class="goal-grid">
      <section class="r5-panel">
        <NuxtLink class="return" to="/">← {{ words.back }}</NuxtLink>
        <h1>{{ words.plan }}</h1>
        <p>{{ words.confirmGoal }}</p>
        <div class="duration" role="group" :aria-label="words.plan">
          <button v-for="duration in durations" :key="duration" class="r5-choice" type="button" :aria-pressed="selectedDuration===duration" @click="selectMinutes(duration)">{{ number(duration) }} {{ words.minutes }}</button>
        </div>
        <div class="r5-controls">
          <NuxtLink class="r5-control" :to="handoff(registerLink())" external data-register-entry data-primary>{{ copyText.choose }} →</NuxtLink>
          <NuxtLink class="r5-control alt" :to="handoff(authLink())" external>{{ t("official.v1.experience.start.login") }}</NuxtLink>
        </div>
        <p role="status">{{ t("official.v1.experience.start.adultBoundary") }}</p>
        <button class="return" @click="openDeviceOptions">{{ t("official.v1.experience.start.devices") }} ↗</button>
      </section>
      <aside class="r5-panel" aria-live="polite">
        <div class="ring"><strong>{{ copyText.overview }}</strong><h2>{{ number(selectedDuration) }} {{ words.minutes }}</h2></div>
        <template v-for="(length,i) in breakdown" :key="i">
          <p v-if="length" class="slot"><strong>{{ copyText.activities[i] }}</strong><span>{{ number(length) }} {{ words.minutes }}</span></p>
        </template>
        <NuxtLink class="return" to="/#practice-example" data-sample-entry>{{ t("official.v1.experience.start.sample") }} ↗</NuxtLink>
      </aside>
    </div>
    <div class="container">
      <section class="v1-start-cards" :aria-label="t('official.v1.experience.start.exampleTitle')">
        <article v-for="card in cards" :key="card.key" class="v1-start-card" :class="`v1-start-card--${card.key}`">
          <div class="v1-start-card-heading"><h2>{{ t(`official.v1.experience.start.${card.key}Title`) }}</h2><span aria-hidden="true"><img src="/figma-v1/assets/start-desktop-168-1723/imgFrame1.svg" alt="" /></span></div>
          <p>{{ t(`official.v1.experience.start.${card.key}Description`) }}</p>
          <NuxtLink :to="card.href">{{ t("official.v1.experience.start.learnMore") }}<span aria-hidden="true">→</span></NuxtLink>
        </article>
      </section>

    </div>
    <SiteModal :open="deviceDialogOpen" :title="t('official.v1.experience.start.deviceDialogTitle')" @close="closeDeviceOptions">
      <p>{{ t("official.v1.experience.start.deviceDialogDescription") }}</p>
      <input class="copy-field v1-start-copy-field" :value="siteAddress" :aria-label="t('official.v1.experience.start.addressLabel')" readonly @focus="selectAddress" />
      <button class="btn btn-primary btn-wide" type="button" @click="copy">{{ t("official.v1.experience.start.copy") }}<SiteIcon name="copy" /></button>
      <p role="status" aria-live="polite">{{ copyState }}</p>
      <p v-if="siteAddress.includes('127.0.0.1') || siteAddress.includes('localhost')" class="dialog-note">{{ t("official.v1.experience.start.localAddressNote") }}</p>
    </SiteModal>
  </div>
</template>

<style scoped>
.v1-start { background:var(--r5-canvas); padding:5vw 0; }
.goal-grid,.v1-start-cards { width:min(1190px,92%); margin:auto; display:grid; grid-template-columns:1.15fr 1fr; gap:26px; }
.goal-grid section { padding:clamp(22px,4vw,60px); }
h1 { font-size:clamp(30px,3.2vw,46px); line-height:1.25; margin:26px 0 16px; }
p { color:var(--r5-muted); margin:18px 0; }
.duration { display:grid; grid-template-columns:1fr 1fr; gap:14px; margin:30px 0; }
.duration button { min-height:68px; font-size:19px; }
.return,.v1-start-card a { color:var(--r5-accent); font-weight:650; min-height:44px; display:inline-flex; align-items:center; }
.ring { padding:32px; border-radius:20px; background:var(--r5-night) url(/r5/planet.svg) center/cover; color:var(--r5-inverse); }
.ring h2 { font-size:36px; color:inherit; margin:22px 0; }
.slot { display:flex; justify-content:space-between; background:var(--r5-canvas); padding:20px; border-radius:16px; }
.v1-start-cards { margin-top:30px; grid-template-columns:repeat(3,1fr); }
.v1-start-card { background:var(--r5-paper); border-radius:20px; padding:24px; }
.v1-start-card-heading { display:flex; justify-content:space-between; }
@media (max-width:820px) { .goal-grid,.v1-start-cards {grid-template-columns:1fr} }
</style>
