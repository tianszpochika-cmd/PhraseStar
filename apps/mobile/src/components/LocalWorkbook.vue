<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { parsePracticeReview, practiceExplanation, readCatalogPages } from '@englishflow/api-client'
import { bindWorkbooks, workbookLevels, type WorkbookState } from '../../../../packages/domain/src/local-workbook'
import { workbookOrder } from '../../../../packages/domain/src/local-program'
import { workbookCopy } from '../../../../packages/i18n/src/local-workbook'
import { useSessionStore } from '../stores/session'
import { mobileApiClient } from '../api/client'
import { createClientId } from '../platform/client-id'
import { b10UiLocale as locale } from '../platform/b10-foundation'

const props=defineProps<{startCode?:string}>()
const emit=defineEmits<{close:[]}>()
const copy=computed(()=>workbookCopy(locale.value))
const session=useSessionStore()
const owner=session.verifiedSubject
const generation=session.identityRevision
const marker='workbook.hint.'+owner
const active=()=>!!owner && owner===session.verifiedSubject && generation===session.identityRevision &&
  session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending
const model=reactive<WorkbookState>({units:[],busy:false,level:'A1',page:0})
const read=(path:string)=>mobileApiClient.request<unknown>(path)
const book=bindWorkbooks(model,{
  active,read,order:workbookOrder,catalog:()=>readCatalogPages('/content/learner/catalog?pageSize=100',read,active),
  write:(path,body,key)=>mobileApiClient.request<unknown>(path,{method:'POST',data:body,header:{'Idempotency-Key':key}}),
  newKey:()=>createClientId('book'),parseReview:parsePracticeReview,
  remember(value){try{if(value)sessionStorage.setItem(marker,value);else sessionStorage.removeItem(marker)}catch{/* session can still be reopened through Assessment */}},
  recall(){try{return sessionStorage.getItem(marker)}catch{return null}},
})
const units=computed(()=>model.units.filter(unit=>unit.level===model.level))
const confirmLeave=ref(false)
function leave() {
  if(!confirmLeave.value && (model.round || model.hasBookmark)) {
    confirmLeave.value=true
    return
  }
  confirmLeave.value=false
  book.back()
}
const round=computed(()=>model.round)
const question=computed(()=>round.value?.questions[model.page])
const result=computed(()=>question.value?.review)
const total=computed(()=>round.value?.primary.length ?? 0)
const answered=computed(()=>round.value?.questions.filter(q=>q.report).length ?? 0)
const reviewed=computed(()=>round.value?.questions.filter(q=>q.review).length ?? 0)
const correct=computed(()=>round.value?.questions.filter(q=>q.review?.correct).length ?? 0)
const note=computed(()=>result.value && practiceExplanation(result.value,locale.value))
function refresh(){if(!document.hidden && model.round && !model.busy && !model.error)void book.revalidate()}
let timer:ReturnType<typeof setInterval>|undefined
onMounted(()=>{
  document.addEventListener('visibilitychange',refresh)
  timer=setInterval(refresh,60000)
  void book.load().then(async()=>{
    if(!active() || !props.startCode || model.error || model.round)return
    const unit=model.units.find(row=>row.code===props.startCode)
    if(!unit){model.error='withdrawn';return}
    model.level=unit.level
    await book.open(unit)
  })
})
onBeforeUnmount(()=>{
  document.removeEventListener('visibilitychange',refresh)
  clearInterval(timer)
  book.dispose()
})
</script>

<template>
  <view class="workbooks" data-workbooks>
    <view class="workbook-nav">
      <button data-book-close :disabled="model.busy" @click="emit('close')">{{ copy.library }}</button>
      <button v-if="!round && !model.error" data-book-refresh :disabled="model.busy" @click="book.load">{{ copy.refresh }}</button>
      <button v-if="round || model.hasBookmark" data-book-back :disabled="model.busy" @click="leave">{{ model.error ? copy.discard : copy.back }}</button>
    </view>
    <view v-if="confirmLeave" class="workbook-panel" role="alert">
      <text>{{ copy.leave }}</text>
      <view class="workbook-nav">
        <button data-book-cancel @click="confirmLeave=false">{{ copy.cancel }}</button>
        <button data-book-discard @click="leave">{{ copy.discard }}</button>
      </view>
    </view>
    <view v-else-if="model.error" class="workbook-panel" role="alert" data-book-error>
      <text class="workbook-strong" v-if="question?.report">{{ copy.saved }}</text>
      <text>{{ copy[model.error] }}</text>
      <button data-book-retry :disabled="model.busy" @click="confirmLeave=false;book.load()">{{ copy.retry }}</button>
    </view>
    <text v-else-if="model.busy" role="status">{{ copy.loading }}</text>
    <view v-else-if="model.offer" class="workbook-panel" data-book-offer>
      <text>{{ model.offer.unit.level }} · {{ model.offer.unit.title }}</text>
      <text>{{ copy.offer }}</text>
      <view class="workbook-nav">
        <button data-book-continue @click="book.chooseRun(true)">{{ copy.resume }}</button>
        <button data-book-restart @click="book.chooseRun(false)">{{ copy.restart }}</button>
        <button data-book-cancel-offer @click="book.back">{{ copy.cancel }}</button>
      </view>
    </view>
    <view v-else-if="round && question" class="workbook-panel" :data-book-round="round.unit.code">
      <text class="workbook-strong">{{ round.unit.level }} · {{ round.unit.title }}</text>
      <text v-if="startCode && startCode!==round.unit.code" role="status" class="muted">{{ copy.pendingLesson }}</text>
      <text v-if="question.type==='GRAMMAR'" class="muted">{{ round.topic }}</text>
      <text v-if="reviewed===total" data-book-score role="status">{{ copy.saved }} · {{ copy.score }} {{ correct }}/{{ total }}</text>
      <text v-else-if="answered===total" data-book-received>{{ copy.saved }} · {{ answered }}/{{ total }}</text>
      <text v-else class="muted">{{ copy.intro }}</text>
      <view class="workbook-nav">
        <button v-for="(entry,index) in round.questions" :key="entry.id" :data-book-page="index"
          :aria-pressed="model.page===index" @click="book.page(index)">
          {{ index+1 }} {{ entry.review ? (entry.review.correct ? '✓' : '×') : entry.report ? '…' : '' }}
        </button>
      </view>
      <text class="muted">{{ question.type==='READING'?copy.reading:copy.grammar }} · {{ model.page+1 }}/{{ total }}</text>
      <text class="workbook-stem" data-book-stem>{{ question.stem }}</text>
      <view v-if="result" class="review" data-book-review>
        <text class="workbook-strong">{{ result.correct?copy.correct:copy.wrong }}</text>
        <text>{{ copy.chosen }} · {{ result.chosen }}</text>
        <text>{{ copy.answer }} · {{ result.answer }}</text>
        <text>{{ copy.why }} · {{ note || copy.noNote }}</text>
      </view>
      <view v-else-if="question.report" class="review" data-book-note-missing role="status">
        <text>{{ copy.later }}</text>
        <button data-book-retry-note @click="book.retryReview">{{ copy.retryNote }}</button>
      </view>
      <view v-else class="answers">
        <button v-for="(option,index) in question.choices" :data-book-option="index" :key="option.id"
          :aria-pressed="question.selected===index" @click="book.select(index)">
          {{ question.selected===index?'✓ ':'' }}{{ option.label }}
        </button>
      </view>
      <view class="workbook-nav">
        <button data-book-prev :disabled="model.page===0" @click="book.page(model.page-1)">{{ copy.previous }}</button>
        <button v-if="!question.report" data-book-submit role="button" :aria-disabled="question.selected<0"
          :disabled="question.selected<0" @click="book.submit">{{ copy.submit }}</button>
        <button v-else-if="model.page+1<total" data-book-next @click="book.next">{{ copy.next }}</button>
        <button v-else data-book-finish @click="reviewed===total ? book.back() : leave()">{{ copy.finish }}</button>
      </view>
    </view>
    <template v-else>
      <text class="workbook-strong">{{ copy.title }} · {{ model.units.length }} {{ copy.lessons }}</text>
      <text class="muted">{{ copy.scope }}</text>
      <view class="workbook-nav">
        <button v-for="level in workbookLevels" :key="level" :data-book-level="level" :aria-pressed="model.level===level"
          @click="model.level=level">{{ level }}</button>
      </view>
      <text v-if="!units.length" role="status">{{ copy.empty }}</text>
      <view v-else class="workbook-grid">
        <view v-for="unit in units" class="workbook-panel" :key="unit.code" :data-book-unit="unit.code">
          <text class="workbook-strong">{{ unit.order }} · {{ unit.title }}</text>
          <text>{{ unit.goal }}</text>
          <button data-book-start @click="book.open(unit)">{{ copy.start }}</button>
        </view>
      </view>
    </template>
  </view>
</template>

<style scoped>
.workbooks,.workbook-grid,.workbook-panel,.answers,.review { display:grid; grid-template-columns:minmax(0,1fr); gap:var(--v2-space-3,1em); }
.workbooks { padding:var(--v2-space-4,1em); padding-block-end:calc(var(--v2-space-5,1.5em) + max(var(--window-bottom,4.5rem),env(safe-area-inset-bottom,0px))); color:var(--v2-ink); background:var(--v2-surface); line-height:1.65; overflow-wrap:anywhere; }
.workbook-grid { grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr)); }
.workbook-panel { align-content:start; border:1px solid var(--v2-line); padding:var(--v2-space-4,1em); border-radius:var(--v2-radius-lg); background:var(--v2-card); }
.workbook-strong { font-weight:700; }
.workbook-stem { white-space:pre-line; }
.muted { color:var(--v2-mut); }
.workbook-nav { display:flex; align-items:center; flex-wrap:wrap; gap:var(--v2-space-2,.6em); }
.workbooks button { margin:0; min-height:2.75rem; min-width:2.75rem; max-width:100%; padding:var(--v2-space-2,.6em) var(--v2-space-3,1em); border-radius:var(--v2-radius-lg); border:1px solid var(--v2-line); background:var(--v2-card); color:var(--v2-brand); font:inherit; line-height:1.4; white-space:normal; cursor:pointer; }
.workbooks button[aria-pressed="true"] { border-color:var(--v2-brand); font-weight:700; background:var(--v2-soft); }
.workbooks button[disabled] { cursor:default; color:var(--v2-mut); }
.workbooks button::after { border:none; }
.answers button { text-align:start; }
.review { border-inline-start:.2em solid var(--v2-brand); padding-inline-start:var(--v2-space-3,1em); }
</style>
