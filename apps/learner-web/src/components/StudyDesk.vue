<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { checkStudyReceipt, restoreReceipts, pendingIndex, proofParagraph, responseNote, getStudyPhrases, consumeStudyEntry, type Phrase, forgetWorkspace, classifyStudyFailure, getStudyMaterial, questionKey, readingPrefs, restoreStudy, resumeQuestion, sendStudyAnswer, stateFor, studySummary, workspaceFor, type StudyKind, type StudyMaterial, type StudyTransport } from '@englishflow/api-client'
import { revisionText, journeyText } from '@englishflow/i18n/r5'
import { createClientId } from '../platform/client-id'
import { useSessionStore } from '../stores/session'
import { useRouter } from 'vue-router'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
const props = defineProps<{ nextTask?:string; completed?: number | null; remaining?: number | null }>()
const session = useSessionStore()
const owner = session.userId ?? ''
const revision = session.authGeneration
const ui = useLearningUi()
const router = useRouter()
const t = computed(() => journeyText(ui.locale.value))
const ux = computed(() => revisionText(ui.locale.value))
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
  read:path=>apiClient.get<unknown>(path),
  write:(path,body,key)=>apiClient.post<unknown>(path,body,{headers:{'Idempotency-Key':key}}),
  newKey:()=>createClientId('study'),
  active:()=>!!owner && owner===session.userId && revision===session.authGeneration && session.isLearningReady,
}
function dueReview(){void router.push('/vocabulary')}
const allDone = computed(() => props.remaining === 0 && !!props.completed)
function doToday(){
  if(!props.nextTask)return go(allDone.value ? 'report' : 'today')
  void router.push({path:'/today',query:{practice:props.nextTask}})
}
function go(to:'today'|'report'){ void router.push(to==='today'?'/today':'/b2/report?from=study'+(state.value.phase==='recap'?'&recap='+state.value.kind:'')) }
function readPrefs(key:string):unknown{return JSON.parse(localStorage.getItem(key) ?? 'null')}
function writePrefs(key:string,data:object){localStorage.setItem(key,JSON.stringify(data))}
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
  try { await sendStudyAnswer(io,state.value,q.value) }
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
onMounted(load)
onUnmounted(()=>{ generation++ })
</script>

<template>
  <section class="desk" data-study-desk :data-kind="state.kind" :data-step="state.phase">
    <div v-if="loadError" role="alert" class="r5-notice care">
      <span>{{ t[loadError] }}</span>
      <button class="r5-control alt" @click="load">{{ t.refresh }}</button>
    </div>
    <div v-else-if="!material" class="r5-notice" role="status">{{ t.load }}</div>
    <template v-else-if="state.phase==='overview'">
      <div class="desk-grid">
        <div class="planet">
          <span class="kicker">{{ t.brand }}　 /　{{ t.tasks }}</span>
          <h2 class="h2">{{ remaining == null ? ux.recheckDay : nextTask ? ux.required : remaining ? ux.recheckDay : completed ? ux.complete : ux.noDue }}</h2>
          <span v-if="remaining===0 && completed===0">{{ ux.nextReview }}</span>
          <span v-else-if="allDone">{{ completed }} / {{ completed }}</span>
          <span v-else-if="remaining!=null">{{ ux.remaining }}　{{ remaining }}</span>
          <button class="r5-control" data-today-primary @click="doToday">{{ nextTask ? ux.todayGo : allDone ? ux.dailyResult : t.today }} →</button>
        </div>
        <div class="r5-panel stats">
          <div class="line"><strong>{{ t.progress }}</strong><button class="plain" @click="go('today')">{{ t.tasks }} ↗</button></div>
          <template v-if="completed!=null && remaining!=null">
            <span>{{ t.tasks }}　{{ completed }} / {{ completed+remaining }}</span>
            <div class="meter"><div :style="{width:(completed+remaining ? 100*completed/(completed+remaining) : 0)+'%'}"></div></div>
          </template>
          <span>{{ ux.extra }} · {{ t.grammar }}　{{ grammar.answered }} / {{ material.questions.grammar.length }}</span>
          <div class="meter"><div :style="{width:100*grammar.answered/Math.max(1,material.questions.grammar.length)+'%'}"></div></div>
          <button class="plain" @click="go('report')">{{ ux.report }} ↗</button>
        </div>
        <div class="r5-panel list">
          <div class="r5-notice" data-extra-note>{{ ux.extraRule }}</div>
          <button v-for="job in pendingItems" :key="questionKey(job.question)" class="r5-choice" data-pending @click="openJob(job)">{{ ux.waiting }} · {{ job.question.stem }} →</button>
          <button v-if="material.word && word.answered" class="plain" data-recall @click="showCard">{{ ux.card }} · {{ material.word.blocks[0].text }}</button>
          <button v-if="material.questions.word.length" class="row" data-word data-first @click="launch('word',0,word.answered>0)">
            <span class="symbol">◇</span><span>{{ word.answered?ux.original:t.start }} · {{ material.word?.blocks[0]?.text }}</span><span>{{ word.answered ? '✓' : '→' }}</span>
          </button>
          <button v-if="material.questions.grammar.length" class="row" data-grammar @click="launch('grammar')">
            <span class="symbol">Aa</span><span>{{ t.grammar }}</span><span>{{ grammar.answered }} / {{ material.questions.grammar.length }}　→</span>
          </button>
          <span v-else>{{ t.unavailable }}</span>
        </div>
        <button v-if="article" class="r5-panel book" data-reader @click="reader">
          <img src="/r5/walk.svg" alt="">
          <div><span class="kicker">{{ t.reading }}　/　{{ article.level }}</span>
          <strong>{{ article.title }}</strong><span>{{ finished ? t.complete : state.paragraph ? ux.continueAt+(state.paragraph+1)+t.of : t.book }}　{{ reading.answered }}/{{ material.questions.reading.length }} →</span></div>
        </button>
      </div>
    </template>
    <template v-else>
      <div class="line toolbar">
        <button class="plain" :disabled="busy" @click="home">← {{ t.overview }}</button>
        <button class="r5-control alt" :disabled="busy" @click="go('today')">{{ t.today }} ↗</button>
      </div>
      <div v-if="state.phase==='card' && material.word" class="r5-panel body" data-word-card>
        <strong class="word">{{ material.word.blocks[0].text }}</strong>
        <span>{{ material.word.blocks[1].text }}</span>
        <button class="r5-choice" :aria-expanded="flipped" @click="flipped=!flipped">{{ flipped?t.fold:ux.flip }}</button>
        <p v-if="flipped">{{ material.word.blocks[0].translation }} · {{ material.word.blocks[1].translation }}</p>
        <div class="r5-notice">{{ ux.free }}</div>
        <button class="r5-control" @click="state.phase=returnPhase">{{ returnPhase==='recap'?t.revisit:t.overview }}</button>
        <p>{{ ux.dueNote }}</p>
        <button class="r5-control alt" @click="dueReview">{{ ux.due }}</button>
      </div>
      <div v-else-if="state.phase==='reader' && article && block" class="r5-panel spread">
        <img class="illustration" :src="shownParagraph ? '/r5/dusk.svg' : '/r5/walk.svg'" alt="">
        <div class="body">
          <div class="line"><strong>{{ article.title }}</strong><span>{{ shownParagraph+1 }} / {{ article.blocks.length }}</span></div>
          <div class="r5-controls">
            <button class="plain" :aria-pressed="state.large" @click="state.large=!state.large">{{ state.large?t.normal:t.larger }}</button>
            <button v-if="block.translation" class="plain" :aria-pressed="state.translate" @click="state.translate=!state.translate">{{ state.translate?t.original:t.translation }}</button>
          </div>
          <div v-if="returnQuestion!==undefined" class="r5-notice" data-evidence>
            <span>{{ evidenceAt===null ? ux.noProof : ux.proof+' · '+(shownParagraph+1)+' / '+article.blocks.length }}</span>
            <button class="r5-control" data-back-question @click="checkReading">{{ ux.returnQuestion }}{{ returnQuestion+1 }}{{ ux.question }}</button>
          </div>
          <div class="passage" :class="{large:state.large, evidence:evidenceAt!==null}" :data-block="shownParagraph+1" aria-live="polite">
            <p lang="en">{{ block.text }}</p><p v-if="state.translate">{{ block.translation }}</p>
          </div>
          <button v-if="block.translation || phrases.length" class="r5-choice" :aria-expanded="state.gloss" @click="state.gloss=!state.gloss">{{ t.meaning }} {{ state.gloss?'−':'+' }}</button>
          <div v-if="state.gloss && (block.translation || phrases.length)" class="r5-notice">
            <div v-for="pair in phrases" :key="pair.phrase"><span lang="en">{{ pair.phrase }}</span>　·　{{ pair.meaning }}</div>
            <span v-if="!phrases.length">{{ block.text }}　·　{{ block.translation }}</span>
          </div>
          <div class="r5-controls">
            <button v-if="evidenceAt===null && state.paragraph>0" class="r5-control alt" @click="state.paragraph--">{{ t.prevBlock }}</button>
            <button v-if="evidenceAt===null && state.paragraph+1<article.blocks.length" class="r5-control" @click="state.paragraph++">{{ t.nextBlock }} →</button>
            <button v-else-if="returnQuestion===undefined && material.questions.reading.length" class="r5-control" @click="checkReading">{{ finished?t.done:t.quiz }} →</button>
          </div>
        </div>
      </div>
      <div v-else-if="state.phase==='recap'" class="r5-panel body">
        <div class="summary"><h2>{{ t.recap }}</h2><span>{{ t.answered }}　{{ progress.answered }}/{{ deck.length }}　　 {{ t.correct }}　{{ progress.correct }}/{{ deck.length }}</span></div>
        <span>{{ ux.history }} {{ ux.extraRule }}</span>
        <button v-if="nextTask" class="r5-control" data-resume-today @click="doToday">{{ ux.todayGo }} · {{ ux.remaining }} {{ remaining }} →</button>
        <button v-if="material.word && word.answered" class="plain" @click="showCard">{{ ux.card }} · {{ material.word.blocks[0].text }}</button>
        <button v-for="(question,i) in deck" :key="questionKey(question)" class="row" :data-replay="i" @click="review(i)">
          <span class="symbol">{{ i+1 }}</span><span>{{ question.stem }}</span>
          <span v-if="state.answers[questionKey(question)]?.first">{{ state.answers[questionKey(question)]?.first?.bucket==='FULL' ? '✓' : '↻' }} {{ t.retry }}</span><span v-else>{{ t.drill }} →</span>
        </button>
        <div class="r5-controls">
          <button class="r5-control" @click="go('report')">{{ ux.report }} ↗</button>
          <button v-if="article" class="r5-control alt" @click="reader">{{ t.book }}</button>
        </div>
      </div>
      <div v-else-if="state.phase==='pause'" class="r5-panel body">
        <h2>{{ t.pauseTitle }}</h2><p>{{ t.pauseText }}</p>
        <button class="r5-control" @click="state.phase='question'">{{ t.resume }}</button>
      </div>
      <template v-else-if="q && answer">
        <div class="line"><h2>{{ heading }}</h2><span>{{ state.index+1 }} / {{ deck.length }}</span></div>
        <div class="r5-panel spread" :class="{compact:state.kind!=='word'}">
          <img v-if="state.kind==='word'" class="illustration" src="/r5/walk.svg" alt="">
          <div class="body">
            <template v-if="state.kind==='word' && material.word">
              <span class="kicker">{{ material.word.title }} · {{ material.word.level }}</span>
              <strong class="word" lang="en">{{ material.word.blocks[0].text }}</strong>
              <strong lang="en">{{ material.word.blocks[1].text }}</strong>
            </template>
            <span v-if="state.focus" class="kicker">{{ t.reviewing }}</span>
            <strong class="question" data-stem>{{ q.stem }}</strong>
            <span v-if="answer.retryKey" class="r5-notice" role="status">{{ ux.resend }}</span>
            <span v-if="state.variant" class="kicker">{{ ux.similar }}</span>
            <div class="picks" :class="{pair:q.options.length===2}">
              <button v-for="(option,i) in q.options" :key="option.key" class="r5-choice" :data-option="i"
                :aria-pressed="option.key===answer.selection" :disabled="busy || !!answer.pending || !!answer.result" @click="choose(option.key)">
                <span>{{ String.fromCharCode(65+i) }}</span>{{ option.text }}
              </button>
            </div>
            <div v-if="state.phase==='feedback' && answer.result" class="r5-notice" :class="answer.result.bucket==='FULL'?'good':'care'" role="status">
              <strong>{{ answer.result.bucket==='FULL' ? '✓ '+t.right : '↻ '+t.wrong }}</strong>
              <div v-if="feedback" data-choice-feedback>
                <p>{{ ux.chosen }} · {{ feedback.chosen }}</p>
                <p>{{ ux.example }} · {{ feedback.sentence }}</p>
                <p>{{ feedback.reason }}</p>
              </div>
              <p v-else>{{ state.kind==='word' ? material.word?.blocks[1]?.translation : answer.result.bucket==='ZERO' ? hint : t.saved }}</p>
              <span v-if="answer.result.attempt!==answer.first?.attempt">{{ t.repeat }}</span>
            </div>
            <div v-else-if="state.phase==='uncertain'" role="alert" class="r5-notice care">
              <strong>{{ t.pending }}</strong><p>{{ !answer.pending?.option && (!answer.error || answer.error==='network') ? ux.awaitingReceipt : t[answer.error ?? 'network'] }}</p>
              <button class="r5-control alt" :disabled="busy" @click="home">{{ ux.later }}</button>
              <button v-if="!answer.error || answer.error==='network'" class="r5-control" :disabled="busy" @click="verify">{{ t.confirm }}</button>
              <button v-else class="r5-control" :disabled="busy" @click="reopen">{{ t.refresh }}</button>
            </div>
            <div v-else class="r5-controls">
              <button v-if="state.kind!=='word'" class="plain" @click="answer.hint=!answer.hint">{{ answer.hint?t.hideHint:t.hint }}</button>
              <button class="plain" :disabled="busy" @click="state.phase='pause'">{{ t.retryLater }}</button>
              <button v-if="state.kind!=='word'" class="r5-control" :disabled="busy || !answer.selection" @click="submit">{{ busy?t.submitting:t.submit }}</button>
              <div v-if="answer.hint || state.kind==='word'" class="r5-notice">{{ busy?t.submitting:hint }}</div>
            </div>
            <div class="r5-controls" :class="{'word-actions':state.kind==='word' && !!answer.result}">
              <button v-if="state.kind==='reading'" class="plain" :disabled="busy" @click="proof">{{ t.proof }}</button>
              <template v-if="answer.result">
                <button v-if="!state.variant && q.guide?.variant" class="r5-control" data-variant @click="extra">{{ ux.similar }}</button>
                <button v-if="state.variant" class="plain" @click="source">{{ ux.returnSource }}</button>
                <button class="r5-control alt" @click="review(state.index)">{{ state.kind==='word'?t.retry:ux.original }}</button>
                <button v-if="state.kind==='word' && material.questions.grammar.length" class="r5-control" @click="advance">{{ t.drill }} →</button>
                <button v-else-if="state.kind!=='word' && !state.variant" class="r5-control" @click="advance">{{ state.focus?t.revisit:state.index+1===deck.length?t.done:t.next }} →</button>
              </template>
            </div>
          </div>
        </div>
      </template>
    </template>
  </section>
</template>
<style scoped>
.desk .evidence { padding:14px; background:var(--r5-care-bg); color:var(--r5-care); border-inline-start:4px solid var(--r5-care); border-radius:12px; }
.desk [data-evidence] { display:flex; gap:10px; flex-wrap:wrap; align-items:center; justify-content:space-between; }
.desk [data-extra-note] { font-size:14px; }
.desk [data-choice-feedback] p { margin:5px 0; }

.desk { color:var(--r5-ink); min-width:0; width:100%; margin:0 auto 18px; font-size:16px; text-align:left; line-height:1.55; letter-spacing:normal; }
.desk .desk-grid { display:grid; grid-template-columns:1.45fr 1fr; gap:18px; }
.desk .planet,.desk .summary { box-sizing:border-box; display:grid; justify-items:start; align-content:center; gap:16px; background:linear-gradient(90deg, color-mix(in srgb, var(--r5-purple) 84%, transparent), transparent 78%), var(--r5-purple) url('/r5/planet.svg') center / cover no-repeat; border-radius:var(--r5-radius); padding:clamp(24px,3vw,46px); color:var(--r5-inverse); }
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
 .desk .planet {
   min-height:210px;
   background-image:linear-gradient(90deg, var(--r5-purple) 0%, color-mix(in srgb, var(--r5-purple) 88%, transparent) 53%, transparent), url('/r5/planet.svg');
   background-position:center, 60% center;
   gap:var(--v2-space-3);
 }
 .desk .planet .h2 { max-width: 78%; text-wrap: balance; }
 .desk .r5-control { min-height:46px; }
 .desk .r5-choice { min-height:56px; }
 .desk .list { padding:12px; gap:8px; }
 .desk .line { gap:8px; }
 .desk .summary { background:var(--r5-night); }
}

</style>
