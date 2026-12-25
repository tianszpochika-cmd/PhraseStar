<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { checkStudyReceipt, restoreReceipts, pendingIndex, proofParagraph, responseNote, getStudyPhrases, consumeStudyEntry, type Phrase, forgetWorkspace, classifyStudyFailure, getStudyMaterial, questionKey, readingPrefs, restoreStudy, resumeQuestion, sendStudyAnswer, stateFor, studySummary, workspaceFor, type StudyKind, type StudyMaterial, type StudyTransport } from '@englishflow/api-client'
import { revisionText, journeyText } from '@englishflow/i18n/r5'
import { createClientId } from '../platform/client-id'
import { useSessionStore } from '../stores/session'
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
import { mobileT } from '../platform/experience'
import { getUniRuntime, openUniPage } from '../platform/uni-runtime'
import { afterSlide, createSwipe } from '../platform/touch'
import { onPageShow } from '../platform/page-show'
import { SPOTS, type SpotName } from '../theme/spots'
import AppIcon from './AppIcon.vue'
import OrbitRing from './OrbitRing.vue'
import StarArt from './StarArt.vue'
import StarBurst from './StarBurst.vue'
import StarSky from './StarSky.vue'
import SlideFx from './SlideFx.vue'
import SkeletonScreen from './SkeletonScreen.vue'
const props = defineProps<{ nextTask?:string; completed?: number | null; remaining?: number | null }>()
/** True while a question, text or recap fills the page, so home can put everything else away. */
const emit = defineEmits<{ focus: [active: boolean] }>()
const session = useSessionStore()
const owner = session.verifiedSubject ?? ''
const revision = session.identityRevision
const t = computed(() => journeyText(b10UiLocale.value))
const ux = computed(() => revisionText(b10UiLocale.value))
const intentKey='study.pending.'+owner
function intentList(){
  try { return pendingIndex(readPrefs(intentKey)) } catch {return {}}
}
const io: StudyTransport = {
  rememberIntent(key,id){
    if (!io.active())return
    const index=intentList()
    if(id) index[key]=id
    else delete index[key]
    try { writePrefs(intentKey,index) } catch { /* keep the live intent in memory */ }
  },
  read: path=>mobileApiClient.request<unknown>(path),
  write: (path,data,key)=>mobileApiClient.request<unknown>(path,{method:'POST',data,header:{'Idempotency-Key':key}}),
  newKey:()=>createClientId('study'),
  active:()=>!!owner && session.verifiedSubject===owner && revision===session.identityRevision && session.isLearningReady,
}
function dueReview(){void openUniPage('/pages/b2-vocabulary/b2-vocabulary')}
function doToday(){
  if(!props.nextTask)return go('today')
  void openUniPage('/pages/today/today?practice='+encodeURIComponent(props.nextTask))
}
function go(to:'today'|'report'){ void openUniPage(to==='today'?'/pages/today/today':'/pages/b10-report/b10-report?view=daily&from=study'+(state.value.phase==='recap'?'&recap='+state.value.kind:'')) }
function readPrefs(key:string){return getUniRuntime().getStorageSync(key)}
function writePrefs(key:string,data:object){getUniRuntime().setStorageSync(key,data)}
const state = ref(workspaceFor(owner))
const material = ref<StudyMaterial>()
const glossary = ref<Phrase[]>([])
const phrases = computed(()=>glossary.value.filter(p=>block.value?.text.toLowerCase().includes(p.phrase.toLowerCase())))
function followEntry(){
  if (!material.value || !io.active())return
  const target=consumeStudyEntry(owner)
  if(target==='pending'){const job=pendingItems.value[0]; if(job) openJob(job)}
  else if(target==='recap' || target==='reading-recap')launch(target==='recap'?'grammar':'reading')
  else if(target==='card')showCard()
  else if (target==='reading') reader()
  else if (target) launch(target)
}
const loadError = ref<ReturnType<typeof classifyStudyFailure>>()
const busy = ref(false)
let generation = 0
const deck = computed(() => material.value?.questions[state.value.kind] ?? [])
const originQuestion=computed(()=>deck.value[state.value.index])
const q = computed(() => state.value.variant ? originQuestion.value?.guide?.variant : originQuestion.value)
const answer = computed(() => q.value ? stateFor(state.value,q.value) : undefined)
const article = computed(() => material.value?.reading)
const evidenceAt=computed(()=>returnQuestion.value!==undefined && q.value && article.value ? proofParagraph(article.value,q.value):null)
const shownParagraph=computed(()=>evidenceAt.value??state.value.paragraph)
const block = computed(() => article.value?.blocks[shownParagraph.value])
const feedback=computed(()=>q.value && answer.value?responseNote(q.value,answer.value):null)
const flipped=ref(false)
const returnPhase=ref<'recap'|'overview'>('overview')
function showCard(){
  if(!material.value?.word)return
  returnPhase.value=state.value.phase==='recap'?'recap':'overview'
  flipped.value=false
  state.value.phase='card'
}
const pendingItems=computed(()=>{
  const materialNow=material.value
  if(!materialNow)return []
  return (['word','grammar','reading'] as const).flatMap(kind=>materialNow.questions[kind].flatMap((q,index)=>{
    const list=[{kind,index,variant:false,question:q}]
    if(q.guide?.variant)list.push({kind,index,variant:true,question:q.guide.variant})
    return list.filter(item=>!!state.value.answers[questionKey(item.question)]?.pending)
  }))
})
function openJob(job:typeof pendingItems.value[number]){
  state.value.kind=job.kind;state.value.index=job.index;state.value.variant=job.variant
  state.value.phase='uncertain'
}
function extra(){
  if(!originQuestion.value?.guide?.variant)return
  state.value.variant=true
  const a=stateFor(state.value,originQuestion.value.guide.variant)
  state.value.phase=a.pending?'uncertain':a.result?'feedback':'question'
}
function source(){
  state.value.variant=false
  state.value.phase='feedback'
}
async function verify(){
  if(busy.value || !q.value)return
  busy.value=true
  try{ await checkStudyReceipt(io,state.value,q.value) }finally{busy.value=false}
}
const grammar = computed(() => studySummary(state.value,material.value?.questions.grammar ?? []))
const reading = computed(() => studySummary(state.value,material.value?.questions.reading ?? []))
const word = computed(() => studySummary(state.value,material.value?.questions.word ?? []))
const progress = computed(() => studySummary(state.value,deck.value))
const heading = computed(() => state.value.kind === 'word' ? t.value.first : state.value.kind === 'reading' ? article.value?.title : t.value.grammar)
const hint = computed(() => state.value.kind === 'word' ? t.value.wordHint : state.value.kind === 'reading' ? t.value.readHint : q.value?.guide?.hint??t.value.clue)
const positionKey = computed(() => ['reading.ui',owner,article.value?.id,article.value?.version].join('.'))
const returnQuestion=ref<number>()
function checkReading() {
  const prior=returnQuestion.value
  returnQuestion.value=undefined
  if(prior!==undefined && material.value){
    resumeQuestion(state.value,material.value,'reading',prior)
    return
  }
  launch('reading')
}
function proof() {
  returnQuestion.value=state.value.index
  reader()
}
const finished = computed(() => reading.value.answered > 0 && reading.value.next < 0)
async function load() {
  const turn=++generation
  loadError.value=undefined
  material.value=undefined
  try {
    const data=await getStudyMaterial(io)
    if (generation!==turn || !io.active()) return
    await restoreReceipts(io,state.value,data,intentList())
    if (generation!==turn || !io.active()) return
    material.value=data
    if (data.reading) {
      try { Object.assign(state.value,readingPrefs(readPrefs(positionKey.value),data.reading)) } catch { /* keep in-memory controls */ }
    }
    restoreStudy(state.value,data)
    followEntry()
    glossary.value=[]
    if(data.reading) {
      const notes=await getStudyPhrases(io,data.reading).catch(()=>[])
      if (generation===turn && io.active()) glossary.value=notes
    }
  } catch(error) {
    if (generation===turn && io.active()) loadError.value=classifyStudyFailure(error)
  }
}
function remember() {
  if(!article.value || !io.active()) return
  const {paragraph,translate,large,gloss}=state.value
  try { writePrefs(positionKey.value,{paragraph,translate,large,gloss}) } catch { /* private mode */ }
}
watch(()=>[state.value.paragraph,state.value.translate,state.value.large,state.value.gloss],remember)
function home() {
  if(busy.value)return
  returnQuestion.value=undefined
  state.value.phase='overview'
  state.value.variant=false
}
function reader() { if(article.value && !busy.value) state.value.phase='reader' }
function launch(kind: StudyKind, item?:number, repeat=false) {
  if(!material.value || busy.value) return
  const list=material.value.questions[kind]
  if (!list.length) return
  const target=item ?? studySummary(state.value,list).next
  state.value.focus=repeat
  state.value.kind=kind
  if (target<0) {state.value.variant=false;state.value.phase='recap'}
  else resumeQuestion(state.value,material.value,kind,target,repeat)
}
// A question replaces the overview in place, so a learner who had scrolled down would land in the middle of it.
watch(()=>[state.value.phase,state.value.kind,state.value.index].join(),()=>{
  if(!['question','reader','recap'].includes(state.value.phase)) return
  const page=getUniRuntime() as {pageScrollTo?:(options:{scrollTop:number;duration:number;fail:()=>void})=>void}
  void nextTick(()=>page.pageScrollTo?.({scrollTop:0,duration:0,fail(){ /* The page left before it could scroll. */ }}))
})
// The next step is drawn where the last button was. A quick second tap must not answer or skip it, and a word answer is sent at once.
const TAP_THROUGH_MS=350
let shownAt=0
watch(()=>[state.value.phase,state.value.kind,state.value.index,state.value.variant].join(),()=>{ shownAt=Date.now() },{flush:'sync'})
const tooSoon=()=>Date.now()-shownAt<TAP_THROUGH_MS
function choose(value:string) {
  if(tooSoon() || busy.value || !answer.value || answer.value.pending || answer.value.result) return
  answer.value.selection=value
  if(state.value.kind==='word') void submit()
}
async function submit() {
  if(!q.value || busy.value || !answer.value?.selection) return
  busy.value=true
  try {
    await sendStudyAnswer(io,state.value,q.value)
    // #ifdef H5
    if (state.value.phase==='feedback' && state.value.kind==='word'){
      await nextTick()
      const feedback=document.querySelector<HTMLElement>('[data-study-desk] [data-verdict]')
      if(feedback && feedback.getBoundingClientRect().bottom>window.innerHeight-150)
        feedback.scrollIntoView({block:'center',behavior:'instant'})
    }
    // #endif
  }
  finally { busy.value=false }
}
function advance() {
  if(tooSoon()) return
  if(state.value.kind==='word') launch('grammar',0,grammar.value.answered>0)
  else if (state.value.focus || state.value.index+1>=deck.value.length) state.value.phase='recap'
  else launch(state.value.kind,state.value.index+1)
}
function review(index: number) {
  const current=deck.value[index]
  if(!current)return
  if(state.value.variant && current.guide?.variant){
    const a=stateFor(state.value,current.guide.variant)
    a.selection='';delete a.result;state.value.phase='question'
  }else launch(state.value.kind,index,!!state.value.answers[questionKey(current)]?.first)
}
function reopen() {
  if(q.value && answer.value?.error==='closed'){
    delete answer.value.pending
    io.rememberIntent?.(questionKey(q.value),null)
  }
  void load()
}
watch(()=>!!material.value && !loadError.value && state.value.phase!=='overview',active=>emit('focus',active),{immediate:true})
const canAdvance=computed(()=>state.value.phase==='feedback' && !!answer.value?.result && !state.value.variant && (state.value.kind!=='word' || !!material.value?.questions.grammar.length))
function turnPage(step:number){
  const next=state.value.paragraph+step
  if(evidenceAt.value===null && article.value?.blocks[next])state.value.paragraph=next
}
/** What a swipe can do now, for the view layer to follow the finger only where it leads somewhere. */
const swipes=computed(()=>{
  if(state.value.phase==='overview' || busy.value)return ''
  if(state.value.phase!=='reader')return canAdvance.value?'edge left':'edge'
  const at=state.value.paragraph
  return ['edge',evidenceAt.value===null && article.value?.blocks[at+1]?'left':'',evidenceAt.value===null && at>0?'right':''].filter(Boolean).join(' ')
})
/** A new question, page or step slides in. Feedback stays on its question. */
const slideTurn=computed(()=>{
  const {phase,kind,index,variant,paragraph}=state.value
  if(phase==='overview')return '0|overview'
  if(phase==='reader')return `${2+paragraph}|reader`
  if(phase==='recap')return `90|recap.${kind}`
  if(phase==='card')return '91|card'
  return `${10+index}|${kind}.${variant}`
})
const swipe=createSwipe(()=>{
  if(state.value.phase==='overview' || busy.value)return {}
  const edge=afterSlide(home)
  if(state.value.phase==='reader')return {edge,left:swipes.value.includes('left')?afterSlide(()=>turnPage(1)):undefined,right:swipes.value.includes('right')?afterSlide(()=>turnPage(-1)):undefined}
  return canAdvance.value?{edge,left:afterSlide(advance)}:{edge}
})
/** The option that was answered shows the result by color, mark and movement. */
const mark=(key:string)=>state.value.phase==='feedback' && answer.value?.result && key===answer.value.selection ? (answer.value.result.bucket==='FULL' ? 'is-right' : 'is-wrong') : ''
const allDone=computed(()=>props.remaining===0 && !!props.completed)
/** What the learner can go back over. The word is there once it was answered. */
const lookBack=computed(()=>{
  const items:{name:SpotName;open:()=>void}[]=[
    {name:'review',open:()=>{void openUniPage('/pages/b2-vocabulary/b2-vocabulary')}},
    {name:'mistakes',open:()=>{void openUniPage('/pages/b10-report/b10-report')}},
    {name:'report',open:()=>go('report')},
  ]
  if(material.value?.word && word.value.answered)items.unshift({name:'recall',open:showCard})
  return items
})
watch(()=>session.isAuthenticated,active=>{ if(!active) forgetWorkspace() })
onPageShow(followEntry)
onMounted(load)
onUnmounted(()=>{ generation++; emit('focus',false) })
</script>

<template>
  <view class="desk" data-study-desk :data-kind="state.kind" :data-step="state.phase" @touchstart="swipe.start" @touchend="swipe.end" @touchcancel="swipe.cancel">
    <SlideFx :turn="slideTurn" :can="swipes" />
    <view v-if="loadError" role="alert" class="r5-notice care">
      <text>{{ t[loadError] }}</text>
      <button type="button" role="button" tabindex="0" class="r5-control alt" @click="load"><AppIcon name="refresh" :size="18" />{{ t.refresh }}</button>
    </view>
    <SkeletonScreen v-else-if="!material" kind="home" :label="t.load" />
    <template v-else-if="state.phase==='overview'">
      <view class="desk-grid">
        <view class="star-hero star-tone--violet now">
          <StarSky />
          <view class="now-top">
            <view class="now-copy">
              <text class="kicker">{{ t.tasks }}</text>
              <view class="h2">{{ remaining == null ? ux.recheckDay : nextTask ? ux.required : remaining ? ux.recheckDay : completed ? ux.complete : ux.noDue }}</view>
              <text v-if="remaining===0 && completed===0" class="now-note">{{ ux.nextReview }}</text>
              <text v-else-if="completed!=null && remaining!=null" class="now-note">{{ completed }} / {{ completed+remaining }}</text>
            </view>
            <OrbitRing :name="allDone ? 'done' : 'today'" :done="completed ?? 0" :total="(completed ?? 0)+(remaining ?? 0)" />
          </view>
          <button type="button" tabindex="0" role="button" class="r5-control" data-today-primary @click="doToday">{{ nextTask?ux.todayGo:t.today }}<AppIcon name="arrow" :size="18" /></button>
        </view>
        <view v-if="pendingItems.length" class="ios-group">
          <button type="button" tabindex="0" role="button" v-for="job in pendingItems" :key="questionKey(job.question)" class="ios-row" data-pending @click="openJob(job)">
            <view class="ios-tile ios-tile--orange" aria-hidden="true"><AppIcon name="refresh" :size="21" /></view>
            <view class="ios-row__copy"><text class="ios-row__title">{{ ux.waiting }}</text><text class="ios-row__desc">{{ job.question.stem }}</text></view><AppIcon name="chev" :size="18" />
          </button>
        </view>
        <view class="extra">
          <view class="star-head"><text class="star-head__title" role="heading" aria-level="2">{{ mobileT('subjects.learn') }}</text></view>
          <view class="star-grid">
            <button type="button" role="button" tabindex="0" v-if="material.questions.word.length" class="star-card star-card--tile star-tone--violet" data-word data-first @click="launch('word',0,word.answered>0)">
              <StarArt name="word" /><text class="star-card__title">{{ mobileT('subjects.word') }}</text><text class="star-card__note">{{ material.word?.blocks[0]?.text }}</text>
              <view v-if="word.answered" class="star-card__badge"><AppIcon name="check" :size="15" :label="t.complete" /></view>
            </button>
            <button type="button" role="button" tabindex="0" v-if="material.questions.grammar.length" class="star-card star-card--tile star-tone--blue" data-grammar @click="launch('grammar')">
              <StarArt name="grammar" /><text class="star-card__title">{{ mobileT('subjects.grammar') }}</text><text class="star-card__note">{{ grammar.answered }} / {{ material.questions.grammar.length }}</text>
              <view v-if="grammar.answered>=material.questions.grammar.length" class="star-card__badge"><AppIcon name="check" :size="15" :label="t.complete" /></view>
            </button>
            <button type="button" role="button" tabindex="0" v-if="article" class="star-card star-card--tile star-tone--green" data-reader @click="reader">
              <StarArt name="reading" /><text class="star-card__title">{{ mobileT('subjects.reading') }}</text><text class="star-card__note">{{ finished ? t.complete : state.paragraph ? ux.continueAt+(state.paragraph+1)+t.of : article.title }}</text>
              <view v-if="finished" class="star-card__badge"><AppIcon name="check" :size="15" :label="t.complete" /></view>
            </button>
          </view>
          <text v-if="!material.questions.grammar.length" class="foot">{{ t.unavailable }}</text>
        </view>
        <view>
          <view class="star-head"><text class="star-head__title" role="heading" aria-level="2">{{ mobileT('subjects.lookBack') }}</text></view>
          <view class="star-grid" :class="{ 'star-grid--four': lookBack.length>3 }">
            <button v-for="item in lookBack" :key="item.name" type="button" tabindex="0" role="button" class="star-card star-card--tile" :class="`star-tone--${SPOTS[item.name].tone}`" :data-recall="item.name==='recall' ? '' : undefined" @click="item.open">
              <StarArt :name="item.name" :size="lookBack.length>3 ? 56 : 72" /><text class="star-card__title">{{ mobileT(`subjects.${item.name}`) }}</text>
            </button>
          </view>
        </view>
      </view>
    </template>
    <template v-else>
      <view class="line toolbar ios-nav">
        <button type="button" role="button" tabindex="0" class="plain ios-round" :aria-label="t.overview" :disabled="busy" @click="home"><AppIcon name="back" :size="24" /></button>
        <view v-if="state.phase==='question' || state.phase==='feedback' || state.phase==='uncertain'" class="steps" role="img" :aria-label="(state.index+1)+' / '+deck.length">
          <view v-for="(_,i) in deck" :key="i" class="step" :class="{on:i<=state.index}"></view>
        </view>
        <text v-else class="ios-nav-title">{{ state.phase==='reader' ? article?.title : state.phase==='recap' ? t.recap : heading }}</text>
        <view class="toolbar-end" aria-hidden="true"></view>
      </view>
      <view v-if="state.phase==='card' && material.word" class="r5-panel body" data-word-card>
        <view class="line"><text class="word">{{ material.word.blocks[0].text }}</text><StarArt name="recall" :size="88" live /></view>
        <text>{{ material.word.blocks[1].text }}</text>
        <button type="button" tabindex="0" role="button" class="r5-choice" :aria-expanded="flipped" @click="flipped=!flipped"><AppIcon name="swap" :size="18" />{{ flipped?t.fold:ux.flip }}</button>
        <view v-if="flipped">{{ material.word.blocks[0].translation }} · {{ material.word.blocks[1].translation }}</view>
        <button type="button" tabindex="0" role="button" class="r5-control" @click="state.phase=returnPhase"><AppIcon name="back" :size="18" />{{ returnPhase==='recap'?t.revisit:t.overview }}</button>
        <button type="button" tabindex="0" role="button" class="r5-control alt" @click="dueReview"><AppIcon name="calendar" :size="18" />{{ ux.due }}</button>
      </view>
      <view v-else-if="state.phase==='reader' && article && block" class="r5-panel spread">
        <image mode="aspectFill" class="illustration" :src="shownParagraph ? '/static/r5/dusk.svg' : '/static/r5/walk.svg'" aria-hidden="true" />
        <view class="body">
          <view class="line">
            <view class="dots" role="img" :aria-label="(shownParagraph+1)+' / '+article.blocks.length"><view v-for="(_,i) in article.blocks" :key="i" class="dot" :class="{on:i===shownParagraph}"></view></view>
            <view class="tools">
              <button type="button" role="button" tabindex="0" class="tool" :aria-pressed="state.large" @click="state.large=!state.large"><AppIcon name="textsize" :size="20" />{{ state.large?t.normal:t.larger }}</button>
              <button type="button" role="button" tabindex="0" v-if="block.translation" class="tool" :aria-pressed="state.translate" @click="state.translate=!state.translate"><AppIcon name="translate" :size="20" />{{ state.translate?t.original:t.translation }}</button>
            </view>
          </view>
          <view v-if="returnQuestion!==undefined" class="r5-notice" data-evidence>
            <text>{{ evidenceAt===null ? ux.noProof : ux.proof+' · '+(shownParagraph+1)+' / '+article.blocks.length }}</text>
            <button type="button" tabindex="0" role="button" class="r5-control" data-back-question @click="checkReading"><AppIcon name="back" :size="18" />{{ ux.returnQuestion }}{{ returnQuestion+1 }}{{ ux.question }}</button>
          </view>
          <view class="passage" :class="{large:state.large, evidence:evidenceAt!==null}" :data-block="shownParagraph+1" aria-live="polite">
            <text class="para" lang="en">{{ block.text }}</text><text class="para" v-if="state.translate">{{ block.translation }}</text>
          </view>
          <button type="button" role="button" tabindex="0" v-if="block.translation || phrases.length" class="r5-choice" :aria-expanded="state.gloss" @click="state.gloss=!state.gloss">{{ t.meaning }}<AppIcon class="fold" :class="{open:state.gloss}" name="down" :size="18" /></button>
          <view v-if="state.gloss && (block.translation || phrases.length)" class="r5-notice">
            <view v-for="pair in phrases" :key="pair.phrase"><text lang="en">{{ pair.phrase }}</text>　·　{{ pair.meaning }}</view>
            <text v-if="!phrases.length">{{ block.text }}　·　{{ block.translation }}</text>
          </view>
          <view class="r5-controls">
            <button type="button" role="button" tabindex="0" v-if="evidenceAt===null && state.paragraph>0" class="r5-control alt" @click="state.paragraph--"><AppIcon name="back" :size="18" />{{ t.prevBlock }}</button>
            <button type="button" role="button" tabindex="0" v-if="evidenceAt===null && state.paragraph+1<article.blocks.length" class="r5-control" @click="state.paragraph++">{{ t.nextBlock }}<AppIcon name="arrow" :size="18" /></button>
            <button type="button" role="button" tabindex="0" v-else-if="returnQuestion===undefined && material.questions.reading.length" class="r5-control" @click="checkReading">{{ finished?t.done:t.quiz }}<AppIcon name="arrow" :size="18" /></button>
          </view>
        </view>
      </view>
      <view v-else-if="state.phase==='recap'" class="r5-panel body">
        <view class="recap-top star-tone--gold">
          <OrbitRing :name="progress.correct===deck.length ? 'done' : 'report'" :done="progress.correct" :total="deck.length" :size="132" />
          <StarBurst v-if="progress.answered && progress.correct===deck.length" />
        </view>
        <view class="summary">
          <view><text class="h2">{{ progress.answered }}/{{ deck.length }}</text><text>{{ t.answered }}</text></view>
          <view><text class="h2">{{ progress.correct }}/{{ deck.length }}</text><text>{{ t.correct }}</text></view>
        </view>
        <text class="now-note">{{ ux.history }} {{ ux.extraRule }}</text>
        <button type="button" tabindex="0" role="button" v-if="nextTask" class="r5-control" data-resume-today @click="doToday">{{ ux.todayGo }} · {{ ux.remaining }} {{ remaining }}<AppIcon name="arrow" :size="18" /></button>
        <button type="button" tabindex="0" role="button" v-if="material.word && word.answered" class="plain" @click="showCard"><AppIcon name="eye" :size="18" />{{ ux.card }} · {{ material.word.blocks[0].text }}</button>
        <button type="button" role="button" tabindex="0" v-for="(question,i) in deck" :key="questionKey(question)" class="row" :data-replay="i" @click="review(i)">
          <text class="symbol">{{ i+1 }}</text><text>{{ question.stem }}</text>
          <AppIcon :class="state.answers[questionKey(question)]?.first?.bucket==='FULL' ? 'done' : 'redo'" :name="state.answers[questionKey(question)]?.first?.bucket==='FULL' ? 'check' : 'refresh'" :size="20" :label="t.retry" />
        </button>
        <view class="r5-controls">
          <button type="button" role="button" tabindex="0" class="r5-control" @click="go('report')"><AppIcon name="chart" :size="18" />{{ mobileT('pages.b10-report.short') }}</button>
          <button type="button" role="button" tabindex="0" v-if="article" class="r5-control alt" @click="reader"><AppIcon name="book" :size="18" />{{ t.book }}</button>
        </view>
      </view>
      <template v-else-if="q && answer">
        <view class="line"><text class="h2">{{ heading }}</text></view>
        <view class="r5-panel spread" :class="{compact:state.kind!=='word'}">
          <image mode="aspectFill" v-if="state.kind==='word'" class="illustration" src="/static/r5/walk.svg" aria-hidden="true" />
          <view class="body">
            <template v-if="state.kind==='word' && material.word">
              <text class="kicker">{{ material.word.title }} · {{ material.word.level }}</text>
              <text class="strong word" lang="en">{{ material.word.blocks[0].text }}</text>
              <text class="strong" lang="en">{{ material.word.blocks[1].text }}</text>
            </template>
            <text v-if="state.focus" class="kicker">{{ t.reviewing }}</text>
            <text class="strong question" data-stem>{{ q.stem }}</text>
            <text v-if="answer.retryKey" class="r5-notice" role="status">{{ ux.resend }}</text>
            <text v-if="state.variant" class="kicker">{{ ux.similar }}</text>
            <view class="picks" :class="{pair:q.options.length===2}">
              <button type="button" role="button" tabindex="0" v-for="(option,i) in q.options" :key="option.key" class="r5-choice" :data-option="i"
                :class="mark(option.key)" :aria-pressed="option.key===answer.selection" :disabled="busy || !!answer.pending || !!answer.result" @click="choose(option.key)">
                <view class="letter"><AppIcon v-if="mark(option.key)" :name="mark(option.key)==='is-right' ? 'check' : 'x'" :size="17" /><text v-else>{{ String.fromCharCode(65+i) }}</text></view><text>{{ option.text }}</text>
              </button>
            </view>
            <view v-if="state.phase==='feedback' && answer.result" data-verdict class="r5-notice" :class="answer.result.bucket==='FULL'?'good':'care'" role="status">
              <view v-if="answer.result.bucket==='FULL'" class="verdict-burst"><StarBurst /></view>
              <text v-if="state.kind==='word'">{{ ux.chosen }} · {{ q.options.find(o=>o.key===answer?.result?.option)?.text }}　</text>
              <text class="strong"><AppIcon :name="answer.result.bucket==='FULL' ? 'check' : 'refresh'" :size="20" />{{ answer.result.bucket==='FULL' ? t.right : t.wrong }}</text>
              <view v-if="feedback" data-choice-feedback>
                <view>{{ ux.chosen }} · {{ feedback.chosen }}</view>
                <view>{{ ux.example }} · {{ feedback.sentence }}</view>
                <view>{{ feedback.reason }}</view>
              </view>
              <view v-else>{{ state.kind==='word' ? material.word?.blocks[1]?.translation : answer.result.bucket==='ZERO' ? hint : t.saved }}</view>
              <text v-if="answer.result.attempt!==answer.first?.attempt">{{ t.repeat }}</text>
            </view>
            <view v-else-if="state.phase==='uncertain'" role="alert" class="r5-notice care">
              <text class="strong">{{ t.pending }}</text><text class="para">{{ !answer.pending?.option && (!answer.error || answer.error==='network') ? ux.awaitingReceipt : t[answer.error ?? 'network'] }}</text>
              <button type="button" tabindex="0" role="button" class="r5-control alt" :disabled="busy" @click="home"><AppIcon name="clock" :size="18" />{{ ux.later }}</button>
              <button type="button" role="button" tabindex="0" v-if="!answer.error || answer.error==='network'" class="r5-control" :disabled="busy" @click="verify"><AppIcon name="check" :size="18" />{{ t.confirm }}</button>
              <button type="button" role="button" tabindex="0" v-else class="r5-control" :disabled="busy" @click="reopen"><AppIcon name="refresh" :size="18" />{{ t.refresh }}</button>
            </view>
            <view v-else class="r5-controls">
              <button type="button" role="button" tabindex="0" v-if="state.kind!=='word'" class="tool" @click="answer.hint=!answer.hint"><AppIcon name="bulb" :size="19" />{{ answer.hint?t.hideHint:t.hint }}</button>
              <button type="button" role="button" tabindex="0" v-if="state.kind!=='word'" class="r5-control" :disabled="busy || !answer.selection" @click="submit"><AppIcon name="check" :size="18" />{{ busy?t.submitting:t.submit }}</button>
              <view v-if="answer.hint || state.kind==='word'" class="r5-notice">{{ busy?t.submitting:hint }}</view>
            </view>
            <view class="r5-controls" :class="{'word-actions':state.kind==='word' && !!answer.result}">
              <button type="button" role="button" tabindex="0" v-if="state.kind==='reading'" class="tool" :disabled="busy" @click="proof"><AppIcon name="search" :size="19" />{{ t.proof }}</button>
              <template v-if="answer.result">
                <button type="button" tabindex="0" role="button" v-if="!state.variant && q.guide?.variant" class="r5-control" data-variant @click="extra"><AppIcon name="spark" :size="18" />{{ ux.similar }}</button>
                <button type="button" tabindex="0" role="button" v-if="state.variant" class="plain" @click="source"><AppIcon name="back" :size="18" />{{ ux.returnSource }}</button>
                <button type="button" role="button" tabindex="0" class="r5-control alt" @click="review(state.index)"><AppIcon name="refresh" :size="18" />{{ state.kind==='word'?t.retry:ux.original }}</button>
                <button type="button" role="button" tabindex="0" v-if="state.kind==='word' && material.questions.grammar.length" class="r5-control" @click="advance">{{ t.drill }}<AppIcon name="arrow" :size="18" /></button>
                <button type="button" role="button" tabindex="0" v-else-if="state.kind!=='word' && !state.variant" class="r5-control" @click="advance">{{ state.focus?t.revisit:state.index+1===deck.length?t.done:t.next }}<AppIcon name="arrow" :size="18" /></button>
              </template>
            </view>
          </view>
        </view>
      </template>
    </template>
  </view>
</template>
<style scoped>
.desk { width: 100%; min-width: 0; margin: 0 auto 18px; color: var(--yx-text-primary); font-size: 16px; line-height: 1.55; text-align: left; letter-spacing: normal; }
.desk button::after { border: none; }
.desk button:focus-visible { outline: 3px solid var(--r5-focus); outline-offset: 3px; }
.desk .desk-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.desk .foot { display: block; margin: 8px 4px 0; color: var(--yx-text-secondary); font-size: 12px; line-height: 18px; }

/* Today's card */
.desk .now { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.desk .now-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.desk .now-copy { display: grid; flex: 1 1 auto; gap: 4px; min-width: 0; }
.desk .now .kicker { font-size: 13px; line-height: 18px; }
.desk .now .h2 { margin: 0; font-size: 24px; line-height: 32px; }
.desk .now-note { display: block; color: var(--yx-text-secondary); font-size: 14px; line-height: 20px; }
.desk .now .r5-control { width: 100%; }

/* Shared text */
.desk .h2 { display: block; margin: 4px 0; font-size: 24px; line-height: 1.3; font-weight: 750; color: inherit; }
.desk .strong { font-size: 1.12em; line-height: 1.5; font-weight: 700; }
.desk .kicker { color: var(--ios-accent); font-size: 14px; font-weight: 650; }
.desk .para { display: block; margin: 10px 0; color: inherit; line-height: 1.65; }
/* The page margin lies outside the desk. This strip lets a swipe that starts at the very edge reach it. */
.desk:not([data-step="overview"])::before { content: ""; position: fixed; z-index: 1; top: 0; bottom: 0; left: 0; width: 18px; }
.desk .line { display: flex; margin-bottom: 8px; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }

/* Bar while studying: it stays put, content passes under it. */
.desk .toolbar { flex-wrap: nowrap; }
.desk .toolbar-end { flex: 0 0 44px; }
.desk .steps { display: flex; flex: 1 1 auto; gap: 5px; max-width: 220px; }
.desk .step { flex: 1 1 0; height: 5px; border-radius: 5px; background: var(--ios-line); transition: background-color .3s; }
.desk .step.on { background: var(--ios-accent); }

/* Cards and controls */
.desk .r5-panel { padding: 18px; border-radius: 20px; }
.desk .body { display: grid; min-width: 0; align-content: center; gap: 16px; }
.desk .r5-control, .desk .r5-choice { margin: 0; font-size: 16px; }
.desk .r5-control { gap: 8px; min-height: 50px; padding: 12px 22px; border: 0; background: var(--ios-accent-fill); color: var(--ios-on-accent); }
.desk .r5-control.alt { background: var(--ios-fill); color: var(--ios-accent); }
.desk .r5-controls { gap: 10px; }
.desk .r5-controls > .r5-control { flex: 1 1 130px; }
.desk .r5-choice { justify-content: flex-start; width: 100%; min-height: 58px; padding: 12px 16px; border: 2px solid transparent; border-radius: 16px; background: var(--ios-fill); box-shadow: none; color: var(--yx-text-primary); line-height: 1.45; text-align: left; }
.desk .r5-choice[aria-pressed="true"] { border-color: var(--ios-accent); background: var(--ios-violet-soft, var(--ios-fill)); color: var(--yx-text-primary); }
.desk .r5-choice[disabled] { opacity: .62; }
.desk .r5-choice[disabled][aria-pressed="true"] { opacity: 1; }
.desk .letter { display: flex; flex: 0 0 28px; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: var(--ios-fill); color: var(--ios-accent); font-size: 14px; font-weight: 700; }
.desk .r5-choice[aria-pressed="true"] .letter { background: var(--ios-accent-fill); color: var(--ios-on-accent); }
.desk .r5-choice.is-right[disabled] { border-color: var(--yx-success); background: var(--ios-green-soft); }
.desk .r5-choice.is-right .letter { background: var(--yx-success); color: var(--yx-surface-card); }
.desk .r5-choice.is-wrong[disabled] { border-color: var(--yx-danger); background: var(--yx-danger-soft); }
.desk .r5-choice.is-wrong .letter { background: var(--yx-danger); color: var(--yx-surface-card); }
.desk [data-verdict] { position: relative; }
.desk .verdict-burst { position: absolute; top: 24px; left: 30px; }
.desk .picks { display: grid; gap: 10px; }
.desk .plain:not(.ios-round), .desk .tool { display: inline-flex; align-items: center; gap: 6px; width: auto; min-height: 44px; margin: 0; padding: 8px 10px; border: 0; border-radius: 14px; background: none; color: var(--ios-accent); font-size: 15px; line-height: 1.5; font-weight: 600; }
.desk .tool[aria-pressed="true"] { background: var(--ios-fill); }
.desk .tools { display: flex; gap: 6px; }
.desk .fold { margin-left: auto; color: var(--yx-text-secondary); transition: transform .25s; }
.desk .fold.open { transform: rotate(180deg); }
.desk .r5-notice { border-radius: 18px; }
.desk .r5-notice .strong { display: flex; align-items: center; gap: 6px; }
.desk [data-choice-feedback] > view { margin: 5px 0; }
.desk [data-evidence] { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }

/* Word, question and reading */
.desk .word { font-size: 40px; line-height: 1.2; letter-spacing: -.5px; }
.desk .question { font-size: 20px; }
.desk .illustration { width: 100%; height: 170px; border-radius: 20px; }
.desk .spread { display: grid; gap: 18px; }
.desk .passage { font-size: 20px; line-height: 1.75; }
.desk .passage.large { font-size: 27px; }
.desk .evidence { padding: 14px; border-inline-start: 4px solid var(--r5-care); border-radius: 14px; background: var(--r5-care-bg); color: var(--r5-care); }
.desk .dots { display: flex; gap: 7px; }
.desk .dot { width: 7px; height: 7px; border-radius: 7px; background: var(--ios-line); transition: width .25s, background-color .25s; }
.desk .dot.on { width: 20px; background: var(--ios-accent); }

/* Recap */
.desk .recap-top { position: relative; justify-self: center; }
.desk .summary { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; text-align: center; }
.desk .summary > view { display: grid; padding: 14px 8px; border-radius: 18px; background: var(--ios-fill); color: var(--yx-text-secondary); font-size: 13px; }
.desk .summary .h2 { margin: 0; color: var(--yx-text-primary); }
.desk .row { display: flex; align-items: center; gap: 12px; box-sizing: border-box; width: 100%; min-height: 56px; margin: 0; padding: 12px 14px; border: 0; border-radius: 18px; background: var(--ios-fill); color: var(--yx-text-primary); font-size: 15px; line-height: 1.5; text-align: left; }
.desk .row > *:nth-child(2) { flex: 1 1 auto; min-width: 0; }
.desk .symbol { display: flex; flex: 0 0 28px; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: var(--ios-card); color: var(--ios-accent); font-size: 14px; font-weight: 700; }
.desk .done { color: var(--yx-success); }
.desk .redo { color: var(--ios-accent); }

/* The next step after a word stays within thumb reach. */
.desk[data-kind=word][data-step=feedback] .body { padding-bottom: 72px; }
.desk .word-actions {
  position: fixed; z-index: 90; right: 16px; bottom: calc(env(safe-area-inset-bottom, 0px) + 10px); left: 16px; display: grid; grid-template-columns: 1fr 1.3fr; gap: 8px; max-width: 520px; margin: 0 auto; padding: 8px; box-sizing: border-box;
  border: 1px solid var(--ios-edge); border-radius: 33px; background: var(--ios-sheet); box-shadow: var(--ios-float); -webkit-backdrop-filter: var(--ios-material); backdrop-filter: var(--ios-material);
}
.desk .word-actions .r5-control { width: 100%; min-width: 0; padding: 12px 8px; }
.desk[data-kind=word][data-step=feedback] .illustration, .desk[data-kind=word][data-step=feedback] .picks { display: none; }
.desk[data-kind=word][data-step=feedback] .word { font-size: 32px; }

@media (min-width: 768px) {
  .desk .desk-grid { grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); align-items: start; }
  .desk .spread:not(.compact) { grid-template-columns: minmax(0, .95fr) minmax(0, 1.2fr); }
  .desk .illustration { height: 100%; min-height: 420px; }
  .desk .compact { max-width: 760px; margin: 0 auto; }
  .desk .r5-controls > .r5-control { flex: 0 1 auto; }
}
</style>
