<script setup lang="ts">
import { revisionText, r5Text, trialCopy } from '@englishflow/i18n/r5'
import { directions } from '../core/catalog'
const emit = defineEmits<{ openPractice: [] }>()
const { locale } = useSiteText()
const copy = computed(() => r5Text(locale.value))
const detail = computed(() => trialCopy(locale.value))
const index = ref(0)
const choice = ref<number | null>(null)
const samples = [
  { stem: 'I enjoy ___ on weekends.', options: ['read', 'reading', 'to read'] },
  { stem: 'They enjoy ___ together.', options: ['sing', 'singing', 'to sing'] },
]
const first = ref<HTMLButtonElement[]>([])
async function another() {
  index.value = 1 - index.value
  choice.value = null
  await nextTick()
  first.value[0]?.focus()
}
</script>
<template>
  <section class="orbit" aria-labelledby="home-hero-title">
    <div class="intro">
      <strong class="audience"><span aria-hidden="true">◎</span> {{ copy.adult }}</strong>
      <h1 id="home-hero-title">{{ copy.intro }}<br><span>{{ copy.headline }}</span></h1>
      <p>{{ index ? detail.extraIntro : copy.invitation }}</p>
      <NuxtLink to="/start" data-primary>{{ copy.previewPlan }} ↗</NuxtLink>
    </div>
    <section id="quick-trial" class="r5-panel sample" tabindex="-1" aria-labelledby="trial-title">
      <div>
        <strong id="trial-title">◫　{{ index ? detail.extra : copy.trial }}</strong>
        <h2 lang="en">{{ samples[index].stem.replace('___',choice===1?samples[index].options[1]:'___') }}</h2>
        <p>{{ detail.clues[index] }}</p>
      </div>
      <div>
        <strong>{{ copy.prompt }}</strong>
        <div class="options">
          <button v-for="(answer,i) in samples[index].options" :key="answer" ref="first" class="r5-choice" :class="{correct:choice===i&&i===1,wrong:choice===i&&i!==1}" :aria-pressed="choice===i" lang="en" @click="choice=i">{{ answer }}</button>
        </div>
        <div role="status" class="feedback" :class="{ok:choice===1,wrong:choice!==null&&choice!==1}">
          <span v-if="choice===null">{{ copy.noCredit }}</span>
          <span v-else>{{ choice===1?'✓':'↻' }} {{ detail.feedback[choice] }} <b v-if="choice!==1">{{ revisionText(locale).fix }}</b></span>
        </div>
        <div v-if="choice===1" class="r5-controls">
          <button class="r5-control alt" @click="another">{{ copy.nextSample }}</button>
          <NuxtLink class="r5-control" to="/start">{{ copy.start }} →</NuxtLink>
        </div>
      </div>
    </section>
    <nav class="directions" :aria-label="copy.explore">
      <NuxtLink to="/courses">{{ copy.explore }}</NuxtLink>
      <NuxtLink v-for="(course,i) in directions" :key="course.id" :to="'/courses/'+course.id">
        <span aria-hidden="true">{{ ['◈','{ }','◉','▤','◫','✎'][i] }}</span>
        <div>{{ copy.samples[i] }}<small>{{ copy.captions[i] }}</small></div>
      </NuxtLink>
    </nav>
    <button class="r5-control alt" @click="emit('openPractice')">{{ detail.more }} ↗</button>
  </section>
</template>
<style scoped>
.orbit { background:linear-gradient(transparent,transparent),url(/r5/hero.svg) center top / 100% auto no-repeat,var(--r5-paper); padding:0 max(5.5vw,(100% - 1280px)/2) 36px; color:var(--r5-ink); }
.intro { min-height:clamp(404px,32vw,470px); display:grid; align-content:center; justify-items:start; gap:21px; color:var(--r5-night); }
.audience,.intro a,.sample>div:first-child strong,.directions span { color:var(--r5-purple); font-size:17px; font-weight:700; }
.intro h1 { font-size:clamp(42px,5.2vw,78px); line-height:1.22; margin:0; letter-spacing:-.035em; font-weight:800; }
.intro h1 span { color:var(--r5-purple); }
.intro p { max-width:42vw; margin:0; font-size:clamp(16px,1.45vw,21px); font-weight:550; }
.intro a { display:inline-flex; min-height:44px; align-items:center; }
.sample { display:grid; grid-template-columns:1fr 1fr; gap:5%; padding:32px; border:1px solid var(--r5-line); box-shadow:var(--r5-lift); }
.sample h2 { font-size:clamp(26px,2.55vw,40px); margin:16px 0; color:var(--r5-ink); line-height:1.3; }
.sample p,.feedback,small { color:var(--r5-muted); margin:0; }
.options { display:grid; gap:12px; grid-template-columns:repeat(3,1fr); margin:16px 0; }
.options button { font-size:20px; min-height:60px; }
.feedback { min-height:24px; }
#quick-trial { scroll-margin-top:105px; }
.options .r5-choice.correct,.feedback.ok { color:var(--r5-good); background:var(--r5-good-bg); border-color:var(--r5-good); }
.options .r5-choice.wrong,.feedback.wrong { color:var(--r5-care); background:var(--r5-care-bg); border-color:var(--r5-care); }
.feedback.wrong,.feedback.ok { padding:12px 16px; border-radius:12px; font-weight:600; margin-bottom:14px; }
.options .correct::before {content:'✓'}
.options .wrong::before {content:'↻'}
.directions { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:40px 0; }
.directions a { display:flex; gap:12px; align-items:center; font-weight:700; min-height:48px; color:var(--r5-ink); }
.directions span { font-size:24px; color:var(--r5-accent); }
small { display:block; font-size:13px; font-weight:450; margin-top:5px; }
:global([data-theme=dark]) .orbit { background-color:var(--r5-canvas); }
@media(max-width:1100px) {
 .orbit { background-size:auto 520px; background-position:60% 0; }
 .intro { min-height:360px; }
 .directions { display:grid; grid-template-columns:repeat(3,1fr); }
 .directions>a:first-child { grid-column:1/-1; }
 .sample { padding:24px; gap:20px; }
 .options button { padding:8px; font-size:17px; }
}
@media(max-width:780px) {
 .orbit { padding:0 5vw 30px; background-size:auto 360px; background-position:54% 0; }
 .intro { padding:25px 0; gap:10px; min-height:310px; }
 .intro h1 { font-size:clamp(27px,7vw,46px); }
 .intro p { font-size:15px; max-width:51vw; color:var(--r5-night); }
 .audience,.intro a { font-size:14px; }
 .sample { grid-template-columns:1fr; padding:20px; }
 .options { gap:6px; }
 .options button { font-size:15px; min-height:48px; }
 .directions { grid-template-columns:1fr 1fr; padding:20px 0; }
}
</style>
