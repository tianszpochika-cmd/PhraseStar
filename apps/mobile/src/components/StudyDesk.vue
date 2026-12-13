<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { checkStudyReceipt, restoreReceipts, pendingIndex, proofParagraph, responseNote, getStudyPhrases, consumeStudyEntry, type Phrase, forgetWorkspace, classifyStudyFailure, getStudyMaterial, questionKey, readingPrefs, restoreStudy, resumeQuestion, sendStudyAnswer, stateFor, studySummary, workspaceFor, type StudyKind, type StudyMaterial, type StudyTransport } from '@englishflow/api-client'
import { revisionText, journeyText } from '@englishflow/i18n/r5'
import { createClientId } from '../platform/client-id'
import { useSessionStore } from '../stores/session'
import { onShow } from '@dcloudio/uni-app'
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
import { getUniRuntime, openUniPage } from '../platform/uni-runtime'
const props = defineProps<{ nextTask?:string; completed?: number | null; remaining?: number | null }>()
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
function choose(value:string) {
  if(busy.value || !answer.value || answer.value.pending || answer.value.result) return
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
watch(()=>session.isAuthenticated,active=>{ if(!active) forgetWorkspace() })
onShow(followEntry)
onMounted(load)
onUnmounted(()=>{ generation++ })
</script>

<template>
  <view class="desk" data-study-desk :data-kind="state.kind" :data-step="state.phase">
    <view v-if="loadError" role="alert" class="r5-notice care">
      <text>{{ t[loadError] }}</text>
      <button type="button" role="button" tabindex="0" class="r5-control alt" @click="load">{{ t.refresh }}</button>
    </view>
    <view v-else-if="!material" class="r5-notice" role="status">{{ t.load }}</view>
    <template v-else-if="state.phase==='overview'">
      <view class="desk-grid">
        <view class="planet">
          <text class="kicker">{{ t.brand }}　 /　{{ t.tasks }}</text>
          <view class="h2">{{ remaining == null ? ux.recheckDay : nextTask ? ux.required : remaining ? ux.recheckDay : completed ? ux.complete : ux.noDue }}</view>
          <text v-if="remaining===0 && completed===0">{{ ux.nextReview }}</text>
          <text v-else-if="remaining!=null">{{ ux.remaining }}　{{ remaining }}</text>
          <button type="button" tabindex="0" role="button" class="r5-control" data-today-primary @click="doToday">{{ nextTask?ux.todayGo:t.today }} →</button>
        </view>
        <view class="r5-panel stats">
          <view class="line"><text class="strong">{{ t.progress }}</text><button type="button" role="button" tabindex="0" class="plain" @click="go('today')">{{ t.tasks }} ↗</button></view>
          <template v-if="completed!=null && remaining!=null">
            <text>{{ t.tasks }}　{{ completed }} / {{ completed+remaining }}</text>
            <view class="meter"><view :style="{width:(completed+remaining ? 100*completed/(completed+remaining) : 0)+'%'}"></view></view>
          </template>
          <text>{{ ux.extra }} · {{ t.grammar }}　{{ grammar.answered }} / {{ material.questions.grammar.length }}</text>
          <view class="meter"><view :style="{width:100*grammar.answered/Math.max(1,material.questions.grammar.length)+'%'}"></view></view>
          <button type="button" role="button" tabindex="0" class="plain" @click="go('report')">{{ ux.report }} ↗</button>
        </view>
        <view class="r5-panel list">
          <view class="r5-notice" data-extra-note>{{ ux.extraRule }}</view>
          <button type="button" tabindex="0" role="button" v-for="job in pendingItems" :key="questionKey(job.question)" class="r5-choice" data-pending @click="openJob(job)">{{ ux.waiting }} · {{ job.question.stem }} →</button>
          <button type="button" tabindex="0" role="button" v-if="material.word && word.answered" class="plain" data-recall @click="showCard">{{ ux.card }} · {{ material.word.blocks[0].text }}</button>
          <button type="button" role="button" tabindex="0" v-if="material.questions.word.length" class="row" data-word data-first @click="launch('word',0,word.answered>0)">
            <text class="symbol">◇</text><text>{{ word.answered?ux.original:t.start }} · {{ material.word?.blocks[0]?.text }}</text><text>{{ word.answered ? '✓' : '→' }}</text>
          </button>
          <button type="button" role="button" tabindex="0" v-if="material.questions.grammar.length" class="row" data-grammar @click="launch('grammar')">
            <text class="symbol">Aa</text><text>{{ t.grammar }}</text><text>{{ grammar.answered }} / {{ material.questions.grammar.length }}　→</text>
          </button>
          <text v-else>{{ t.unavailable }}</text>
        </view>
        <button type="button" role="button" tabindex="0" v-if="article" class="r5-panel book" data-reader @click="reader">
          <image mode="aspectFill" src="/static/r5/walk.svg" aria-hidden="true" />
          <view><text class="kicker">{{ t.reading }}　/　{{ article.level }}</text>
          <text class="strong">{{ article.title }}</text><text>{{ finished ? t.complete : state.paragraph ? ux.continueAt+(state.paragraph+1)+t.of : t.book }}　{{ reading.answered }}/{{ material.questions.reading.length }} →</text></view>
        </button>
      </view>
    </template>
    <template v-else>
      <view class="line toolbar">
        <button type="button" role="button" tabindex="0" class="plain" :disabled="busy" @click="home">← {{ t.overview }}</button>
        <button type="button" role="button" tabindex="0" class="r5-control alt" :disabled="busy" @click="go('today')">{{ t.today }} ↗</button>
      </view>
      <view v-if="state.phase==='card' && material.word" class="r5-panel body" data-word-card>
        <text class="word">{{ material.word.blocks[0].text }}</text>
        <text>{{ material.word.blocks[1].text }}</text>
        <button type="button" tabindex="0" role="button" class="r5-choice" :aria-expanded="flipped" @click="flipped=!flipped">{{ flipped?t.fold:ux.flip }}</button>
        <view v-if="flipped">{{ material.word.blocks[0].translation }} · {{ material.word.blocks[1].translation }}</view>
        <view class="r5-notice">{{ ux.free }}</view>
        <button type="button" tabindex="0" role="button" class="r5-control" @click="state.phase=returnPhase">{{ returnPhase==='recap'?t.revisit:t.overview }}</button>
        <view>{{ ux.dueNote }}</view>
        <button type="button" tabindex="0" role="button" class="r5-control alt" @click="dueReview">{{ ux.due }}</button>
      </view>
      <view v-else-if="state.phase==='reader' && article && block" class="r5-panel spread">
        <image mode="aspectFill" class="illustration" :src="shownParagraph ? '/static/r5/dusk.svg' : '/static/r5/walk.svg'" aria-hidden="true" />
        <view class="body">
          <view class="line"><text class="strong">{{ article.title }}</text><text>{{ shownParagraph+1 }} / {{ article.blocks.length }}</text></view>
          <view class="r5-controls">
            <button type="button" role="button" tabindex="0" class="plain" :aria-pressed="state.large" @click="state.large=!state.large">{{ state.large?t.normal:t.larger }}</button>
            <button type="button" role="button" tabindex="0" v-if="block.translation" class="plain" :aria-pressed="state.translate" @click="state.translate=!state.translate">{{ state.translate?t.original:t.translation }}</button>
          </view>
          <view v-if="returnQuestion!==undefined" class="r5-notice" data-evidence>
            <text>{{ evidenceAt===null ? ux.noProof : ux.proof+' · '+(shownParagraph+1)+' / '+article.blocks.length }}</text>
            <button type="button" tabindex="0" role="button" class="r5-control" data-back-question @click="checkReading">{{ ux.returnQuestion }}{{ returnQuestion+1 }}{{ ux.question }}</button>
          </view>
          <view class="passage" :class="{large:state.large, evidence:evidenceAt!==null}" :data-block="shownParagraph+1" aria-live="polite">
            <text class="para" lang="en">{{ block.text }}</text><text class="para" v-if="state.translate">{{ block.translation }}</text>
          </view>
          <button type="button" role="button" tabindex="0" v-if="block.translation || phrases.length" class="r5-choice" :aria-expanded="state.gloss" @click="state.gloss=!state.gloss">{{ t.meaning }} {{ state.gloss?'−':'+' }}</button>
          <view v-if="state.gloss && (block.translation || phrases.length)" class="r5-notice">
            <view v-for="pair in phrases" :key="pair.phrase"><text lang="en">{{ pair.phrase }}</text>　·　{{ pair.meaning }}</view>
            <text v-if="!phrases.length">{{ block.text }}　·　{{ block.translation }}</text>
          </view>
          <view class="r5-controls">
            <button type="button" role="button" tabindex="0" v-if="evidenceAt===null && state.paragraph>0" class="r5-control alt" @click="state.paragraph--">{{ t.prevBlock }}</button>
            <button type="button" role="button" tabindex="0" v-if="evidenceAt===null && state.paragraph+1<article.blocks.length" class="r5-control" @click="state.paragraph++">{{ t.nextBlock }} →</button>
            <button type="button" role="button" tabindex="0" v-else-if="returnQuestion===undefined && material.questions.reading.length" class="r5-control" @click="checkReading">{{ finished?t.done:t.quiz }} →</button>
          </view>
        </view>
      </view>
      <view v-else-if="state.phase==='recap'" class="r5-panel body">
        <view class="summary"><text class="h2">{{ t.recap }}</text><text>{{ t.answered }}　{{ progress.answered }}/{{ deck.length }}　　 {{ t.correct }}　{{ progress.correct }}/{{ deck.length }}</text></view>
        <text>{{ ux.history }} {{ ux.extraRule }}</text>
        <button type="button" tabindex="0" role="button" v-if="nextTask" class="r5-control" data-resume-today @click="doToday">{{ ux.todayGo }} · {{ ux.remaining }} {{ remaining }} →</button>
        <button type="button" tabindex="0" role="button" v-if="material.word && word.answered" class="plain" @click="showCard">{{ ux.card }} · {{ material.word.blocks[0].text }}</button>
        <button type="button" role="button" tabindex="0" v-for="(question,i) in deck" :key="questionKey(question)" class="row" :data-replay="i" @click="review(i)">
          <text class="symbol">{{ i+1 }}</text><text>{{ question.stem }}</text>
          <text>{{ state.answers[questionKey(question)]?.first?.bucket==='FULL' ? '✓' : '↻' }} {{ t.retry }}</text>
        </button>
        <view class="r5-controls">
          <button type="button" role="button" tabindex="0" class="r5-control" @click="go('report')">{{ ux.report }} ↗</button>
          <button type="button" role="button" tabindex="0" v-if="article" class="r5-control alt" @click="reader">{{ t.book }}</button>
        </view>
      </view>
      <view v-else-if="state.phase==='pause'" class="r5-panel body">
        <text class="h2">{{ t.pauseTitle }}</text><text class="para">{{ t.pauseText }}</text>
        <button type="button" role="button" tabindex="0" class="r5-control" @click="state.phase='question'">{{ t.resume }}</button>
      </view>
      <template v-else-if="q && answer">
        <view class="line"><text class="h2">{{ heading }}</text><text>{{ state.index+1 }} / {{ deck.length }}</text></view>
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
                :aria-pressed="option.key===answer.selection" :disabled="busy || !!answer.pending || !!answer.result" @click="choose(option.key)">
                <text>{{ String.fromCharCode(65+i) }}</text>{{ option.text }}
              </button>
            </view>
            <view v-if="state.phase==='feedback' && answer.result" data-verdict class="r5-notice" :class="answer.result.bucket==='FULL'?'good':'care'" role="status">
              <text v-if="state.kind==='word'">{{ ux.chosen }} · {{ q.options.find(o=>o.key===answer?.result?.option)?.text }}　</text>
              <text class="strong">{{ answer.result.bucket==='FULL' ? '✓ '+t.right : '↻ '+t.wrong }}</text>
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
              <button type="button" tabindex="0" role="button" class="r5-control alt" :disabled="busy" @click="home">{{ ux.later }}</button>
              <button type="button" role="button" tabindex="0" v-if="!answer.error || answer.error==='network'" class="r5-control" :disabled="busy" @click="verify">{{ t.confirm }}</button>
              <button type="button" role="button" tabindex="0" v-else class="r5-control" :disabled="busy" @click="reopen">{{ t.refresh }}</button>
            </view>
            <view v-else class="r5-controls">
              <button type="button" role="button" tabindex="0" v-if="state.kind!=='word'" class="plain" @click="answer.hint=!answer.hint">{{ answer.hint?t.hideHint:t.hint }}</button>
              <button type="button" role="button" tabindex="0" class="plain" :disabled="busy" @click="state.phase='pause'">{{ t.retryLater }}</button>
              <button type="button" role="button" tabindex="0" v-if="state.kind!=='word'" class="r5-control" :disabled="busy || !answer.selection" @click="submit">{{ busy?t.submitting:t.submit }}</button>
              <view v-if="answer.hint || state.kind==='word'" class="r5-notice">{{ busy?t.submitting:hint }}</view>
            </view>
            <view class="r5-controls" :class="{'word-actions':state.kind==='word' && !!answer.result}">
              <button type="button" role="button" tabindex="0" v-if="state.kind==='reading'" class="plain" :disabled="busy" @click="proof">{{ t.proof }}</button>
              <template v-if="answer.result">
                <button type="button" tabindex="0" role="button" v-if="!state.variant && q.guide?.variant" class="r5-control" data-variant @click="extra">{{ ux.similar }}</button>
                <button type="button" tabindex="0" role="button" v-if="state.variant" class="plain" @click="source">{{ ux.returnSource }}</button>
                <button type="button" role="button" tabindex="0" class="r5-control alt" @click="review(state.index)">{{ state.kind==='word'?t.retry:ux.original }}</button>
                <button type="button" role="button" tabindex="0" v-if="state.kind==='word' && material.questions.grammar.length" class="r5-control" @click="advance">{{ t.drill }} →</button>
                <button type="button" role="button" tabindex="0" v-else-if="state.kind!=='word' && !state.variant" class="r5-control" @click="advance">{{ state.focus?t.revisit:state.index+1===deck.length?t.done:t.next }} →</button>
              </template>
            </view>
          </view>
        </view>
      </template>
    </template>
  </view>
</template>
<style scoped>
.desk .evidence { padding:14px; background:var(--r5-care-bg); color:var(--r5-care); border-inline-start:4px solid var(--r5-care); border-radius:12px; }
.desk [data-evidence] { display:flex; gap:10px; flex-wrap:wrap; align-items:center; justify-content:space-between; }
.desk [data-extra-note] { font-size:14px; }
.desk [data-choice-feedback] p { margin:5px 0; }

.desk { color:var(--r5-ink); min-width:0; width:100%; margin:0 auto 18px; font-size:16px; text-align:left; line-height:1.55; letter-spacing:normal; }
.desk .desk-grid { display:grid; grid-template-columns:1.45fr 1fr; gap:18px; }
.desk .planet,.desk .summary { box-sizing:border-box; display:grid; justify-items:start; align-content:center; gap:16px; background:var(--r5-purple) url('/static/r5/planet.svg') center / cover no-repeat; border-radius:var(--r5-radius); padding:clamp(24px,3vw,46px); color:var(--r5-inverse); }
.desk .planet { min-height:272px; }
.desk .planet .r5-control { background:var(--r5-inverse); color:var(--r5-purple); }
.desk .h2,.desk h2 { font-weight:750; line-height:1.3; font-size:clamp(24px,2.4vw,38px); color:inherit; margin:10px 0; }
.desk .strong,.desk strong { font-weight:700; font-size:1.17em; line-height:1.55; }
.desk .stats,.desk .list,.desk .body { display:grid; align-content:center; gap:16px; }
.desk .stats { justify-items:stretch; }
.desk .meter { height:10px; overflow:hidden; border-radius:10px; background:var(--r5-tint); }
.desk .meter>view,.desk .meter>div { height:100%; background:var(--r5-accent); border-radius:inherit; }
.desk .line,.desk .row { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:12px; }
.desk .plain,.desk .row,.desk .book { border:0; min-height:44px; color:var(--r5-accent); font-weight:650; font-size:15px; margin:0; cursor:pointer; line-height:1.55; text-align:left; }
.desk .plain { background:none; padding:8px 4px; }
.desk .row { background:var(--r5-canvas); padding:14px; border-radius:16px; width:100%; box-sizing:border-box; }
.desk .symbol { display:inline-grid; place-items:center; background:var(--r5-tint); color:var(--r5-accent); width:40px; height:40px; border-radius:12px; }
.desk .row>*:nth-child(2) { flex:1; color:var(--r5-ink); }
.desk .book { display:flex; gap:16px; align-items:center; padding:16px; }
.desk .book img,.desk .book image { width:42%; min-height:138px; object-fit:cover; border-radius:16px; flex-shrink:0; }
.desk .book strong,.desk .book .strong { color:var(--r5-ink); display:block; margin:10px 0; font-size:22px; }
.desk .toolbar { margin-bottom:14px; }
.desk .spread { display:grid; grid-template-columns:minmax(0,.95fr) minmax(0,1.2fr); gap:var(--r5-gap); margin-top:15px; }
.desk .compact { display:block; max-width:880px; margin:24px auto; }
.desk .illustration { width:100%; height:100%; min-height:420px; border-radius:20px; object-fit:cover; }
.desk .word { font-size:clamp(38px,5vw,64px); line-height:1.22; }
.desk .body { min-width:0; padding:clamp(12px,2vw,30px); }
.desk .question { font-size:clamp(20px,1.8vw,28px); }
.desk .picks { display:grid; gap:12px; margin:6px 0; }
.desk .pair { grid-template-columns:1fr 1fr; }
.desk .r5-choice { justify-content:flex-start; min-height:60px; width:100%; margin:0; line-height:1.45; }
.desk .r5-choice:disabled[aria-pressed=true] { opacity:1; }
.desk .kicker { font-weight:650; font-size:15px; color:var(--r5-accent); }
.desk .planet .kicker { color:inherit; }
.desk .passage { font-size:22px; line-height:1.75; }
.desk .large { font-size:29px; }
.desk p,.desk .para { display:block; margin:12px 0; line-height:1.65; color:inherit; }
.desk button::after { border:none; }
.desk button:focus-visible { outline:3px solid var(--r5-focus); outline-offset:3px; }
@media(max-width:980px){
 .desk .desk-grid,.desk .spread,.desk .pair { grid-template-columns:1fr; }
 .desk .illustration { height:185px; min-height:0; }
 .desk .desk-grid { gap:14px; }
 .desk .body { padding:0; }
 .desk .book img,.desk .book image { min-height:92px; height:92px; width:34%; }
 .desk .stats { gap:10px; }
 .desk .planet { min-height:210px; background-position:60% center; gap:12px; }
 .desk .r5-control { min-height:46px; }
 .desk .r5-choice { min-height:56px; }
 .desk .list { padding:12px; gap:8px; }
 .desk .line { gap:8px; }
 .desk .summary { background:var(--r5-night); }
}
.desk .r5-panel { --r5-gap:18px; }
.desk .r5-control,.desk .r5-choice { font-size:16px; margin:0; padding:12px 18px; }
.desk .r5-control { color:var(--r5-inverse); background:var(--r5-purple); }
.desk .alt { color:var(--r5-accent); background:var(--r5-tint); }
.desk .book image { height:134px; }
.desk .planet { background-image:url('/static/r5/planet.svg'); }
@media(max-width:700px){
 .desk[data-kind=word][data-step=question],.desk[data-kind=word][data-step=feedback] { border-radius:22px; padding:14px; box-sizing:border-box; background:var(--r5-night) url('/static/r5/today.svg') top center / 100% auto no-repeat; }
 .desk[data-kind=word] .toolbar .plain,.desk[data-kind=word] .line>.h2,.desk[data-kind=word][data-step=question]>.line,.desk[data-kind=word][data-step=feedback]>.line { color:var(--r5-inverse); }
 .desk[data-kind=word] .illustration { display:none; }
 .desk .word { font-size:38px; }
 .desk .book image { height:92px; }
}
</style>

<style scoped>
.desk[data-kind=word][data-step=feedback] .body { padding-bottom:104px; }
.desk .word-actions {
  position:fixed; left:50%; transform:translateX(-50%); width:min(520px,calc(100vw - 24px));
  z-index:90; bottom:calc(max(58px,var(--window-bottom,0px)) + env(safe-area-inset-bottom,0px) + 8px);
  display:grid; grid-template-columns:1fr 1.2fr; gap:8px; padding:8px; box-sizing:border-box;
  border:1px solid var(--r5-line); border-radius:22px; background:var(--r5-paper); box-shadow:var(--r5-lift);
}
.desk .word-actions .r5-control { width:100%; min-width:0; padding:12px 4px; min-height:50px; font-size:15px; }
</style>

<style scoped>
@media(max-width:700px) {
  .desk[data-kind=word][data-step=feedback] .picks { display:none; }
  .desk[data-kind=word][data-step=feedback] .body { gap:10px; }
  .desk[data-kind=word][data-step=feedback] .word { font-size:30px; }
  .desk[data-kind=word][data-step=feedback] .question { font-size:17px; }
  .desk[data-kind=word][data-step=feedback] .para { margin:4px 0; }
}
</style>
