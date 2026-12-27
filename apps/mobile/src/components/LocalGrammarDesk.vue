<script setup lang="ts">
import { labelField } from '../platform/native-field-label'
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { grammarCopy } from '@englishflow/i18n/local-grammar'
import { activeTopic, answerFor, bindGrammar, due, availableLevels, grammarDesk, type Mode, type Topic } from '../../../../packages/domain/src/local-grammar'
import { useSessionStore } from '../stores/session'
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
import { openUniPage } from '../platform/uni-runtime'
const locale=b10UiLocale

const props = withDefaults(defineProps<{mode?: Mode, initial?: string}>(),{mode:'practice'})
const account = useSessionStore()
const owner = account.verifiedSubject
const t = computed(()=>grammarCopy(locale.value))
const s = reactive(grammarDesk())
const topic = computed(()=>activeTopic(s))
const task = computed(()=>s.page?.current)
const canSubmit = computed(()=>!!answerFor(s) && !s.busy && !s.pending)
const practice = computed(()=>props.mode==='practice')
const levels = computed(() => availableLevels(s))
const records = computed(()=>(s.page?.topics??[]).filter(entry=>entry.answered>0 && (props.mode!=='mistakes'||!!entry.dueAt))
  .sort((a,b)=>(b.latest?.completedAt??'').localeCompare(a.latest?.completedAt??'')))
const listed = computed(()=>practice.value ? (s.page?.topics??[]).filter(item=>item.cefrLevel===s.level) : records.value)
const labels = computed(()=>s.order.map(id=>task.value?.exercise.options?.find(o=>o.id===id)?.label).join(' '))
let alive = true
const desk=bindGrammar(s,{
  allowed:()=>alive&&!document.hidden&&!!owner&&owner===account.verifiedSubject
    && account.isLearningReady&&!account.learningConsentWithdrawn&&!account.deletionPending,
  send:(path,command,key)=>mobileApiClient.request(path, command
    ? {method:'POST',header:{'Idempotency-Key':key!},data:command} : {})
})
function visit(entry:Topic) {
  openUniPage('/pages/b3-grammar/b3-grammar?point='+encodeURIComponent(entry.topicCode))
}
function date(value:string) {
  return new Date(value).toLocaleString(locale.value,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
}
async function visible() {
  if(document.hidden){desk.hide();return}
  await desk.reload()
  if(s.page && !s.page.current) {
    const point=s.page.topics.find(item=>item.topicCode===props.initial)
    if(point)s.level=point.cefrLevel
  }
}
onMounted(()=>{document.addEventListener('visibilitychange',visible);void visible()})
onBeforeUnmount(()=>{alive=false;document.removeEventListener('visibilitychange',visible);desk.hide()})
</script>

<template>
  <view class="practice" :data-grammar-lab="mode" :aria-busy="s.busy">
    <view class="bar spread">
      <view class="intro">
        <view role="heading" aria-level="2" class="heading">{{ t.title }}</view>
        <view class="muted">{{ practice ? t.note : t.summary }}</view>
      </view>
      <button v-if="!s.pending && !task" data-grammar-refresh :disabled="s.busy" @click="desk.reload()">{{ t.refresh }}</button>
    </view>
    <view v-if="s.error" class="bar warning" role="alert">
      <text>{{ t.errors[s.error] }}</text>
      <button v-if="s.error!=='invalid'" :disabled="s.busy" data-grammar-retry @click="desk.retry()">{{ t.retry }}</button>
    </view>
    <text v-if="s.busy" role="status">{{ t.loading }}</text>
    <template v-if="s.page">
      <view v-if="practice && topic && task" class="exercise" :data-grammar-kind="topic.kind">
        <view class="bar spread">
          <text class="badge">{{ topic.cefrLevel }} · {{ t.kind[topic.kind] }}</text>
          <text v-if="task.review" class="muted">{{ t.repair }}</text>
        </view>
        <text class="strong">{{ topic.point }}</text>
        <view class="stem" data-grammar-prompt>{{ task.exercise.prompt }}</view>
        <view v-if="task.feedback" class="feedback" data-grammar-feedback :data-correct="task.feedback.correct?'yes':'no'" role="status">
          <text class="strong">{{ task.feedback.correct ? t.correct : t.wrong }} · {{ t.saved }}</text>
          <text v-if="task.feedback.errorCategory">{{ t.label }} · {{ t.category[task.feedback.errorCategory] }}</text>
          <view>{{ t.reference }} · {{ task.feedback.example }}</view>
          <view>{{ t.reason }} · {{ task.feedback.explanation }}</view>
          <text v-if="topic.dueAt" class="muted">{{ t.stage[topic.reviewStage] }} · {{ due(s,topic) ? t.due : date(topic.dueAt) }}</text>
          <button class="primary" data-grammar-next :disabled="s.busy || s.pending" @click="desk.act('NEXT')">{{ t.finish }}</button>
        </view>
        <template v-else>
          <template v-if="topic.kind==='REORDER'">
            <view class="muted">{{ t.instruction }}</view>
            <view class="bar assembled">
              <text data-grammar-sentence>{{ labels }}</text>
              <button :disabled="s.busy||s.pending||!s.order.length" @click="s.order=[]">{{ t.reset }}</button>
            </view>
          </template>
          <view v-if="task.exercise.options" class="answers" :class="{chips:topic.kind==='REORDER'}">
            <button v-for="o in task.exercise.options" :key="o.id" :data-grammar-option="o.id"
              :aria-pressed="s.order.includes(o.id)||s.selected===o.id" :disabled="s.busy||s.pending" @click="desk.choose(o.id)">
              <text v-if="s.order.includes(o.id)">{{ s.order.indexOf(o.id)+1 }} · </text>{{ o.label }}
            </button>
          </view>
          <view v-else class="answer-box">
            <view class="muted">{{ t.tip }}</view>
            <textarea v-model="s.text" :ref="field => labelField(field, t.answer)" :disabled="s.busy || s.pending" :placeholder="t.answer" :aria-label="t.answer"
                :maxlength="320" data-grammar-text spellcheck="false" />
          </view>
          <view class="bar spread">
            <button data-grammar-leave :disabled="s.busy||s.pending" @click="desk.act('CLOSE')">{{ t.leave }}</button>
            <button class="primary" data-grammar-submit :disabled="!canSubmit" @click="desk.act('ANSWER')">{{ t.submit }}</button>
          </view>
        </template>
      </view>
      <template v-else>
        <view v-if="practice" class="levels" :class="{ single: levels.length === 1 }">
          <button v-for="grade in levels" :key="grade" :disabled="s.busy||s.pending" :data-grammar-grade="grade"
            :aria-pressed="grade===s.level" @click="s.level=grade">{{ grade }}</button>
        </view>
        <view v-else class="bar">
          <text class="strong">{{ mode==='mistakes'?t.weak:t.history }} · {{ records.length }}</text>
          <button v-if="topic" @click="visit(topic)">{{ t.resume }}</button>
        </view>
        <view v-if="!listed.length" class="muted">{{ practice?t.empty:mode==='mistakes'?t.noErrors:t.none }}</view>
        <view class="topics">
          <view v-for="item in listed" :key="item.topicCode" class="tile"
            :class="{target:initial===item.topicCode}" :data-grammar-topic="item.topicCode">
            <view class="bar spread">
              <text class="badge">{{ item.cefrLevel }} · {{ t.kind[item.kind] }}</text>
              <text v-if="item.answered" class="muted">{{ t.result }} · {{ item.correct }}/{{ item.answered }}</text>
            </view>
            <text class="strong">{{ item.point }}</text>
            <view v-if="!practice&&item.latest" class="result">
              <text>{{ item.latest.correct?t.correct:t.wrong }} · {{ date(item.latest.completedAt) }}</text>
              <text v-if="item.latest.errorCategory">{{ t.label }} · {{ t.category[item.latest.errorCategory] }}</text>
              <view class="muted">{{ item.latest.explanation }}</view>
            </view>
            <text v-if="item.dueAt" data-grammar-stage class="muted">{{ t.stage[item.reviewStage] }} · {{ due(s,item)?t.due:date(item.dueAt) }}</text>
            <text v-else-if="item.reviewStage==='COMPLETED'" class="muted">{{ t.done }}</text>
            <button v-if="practice" :disabled="s.busy||s.pending||!!item.dueAt&&!due(s,item)"
              :data-grammar-start="item.topicCode" @click="desk.act(item.dueAt?'REVIEW':'OPEN',item)">
              {{ !item.dueAt?t.practice:due(s,item)?t.repair:t.later }}
            </button>
            <button v-else :data-grammar-link="item.topicCode" @click="visit(item)">{{ t.open }}</button>
          </view>
        </view>
      </template>
    </template>
  </view>
</template>

<style scoped>
.practice,.feedback,.tile,.exercise,.topics,.answers,.result,.answer-box{box-sizing:border-box;display:grid;gap:var(--v2-space-3);align-content:start;min-width:0;overflow-wrap:anywhere;color:var(--v2-ink);line-height:1.65}
.practice{font-size:var(--v2-text-md);padding:var(--v2-space-4);background:var(--v2-card);border-radius:var(--v2-radius-lg);border:1px solid var(--v2-line);margin-block:var(--v2-space-3)}
.practice .heading{margin:0}
.practice .heading{font-size:var(--v2-text-lg);font-weight:700}
.practice .strong{font-weight:700}
.bar{display:flex;align-items:center;flex-wrap:wrap;gap:var(--v2-space-2)}
.spread{justify-content:space-between}
.intro{min-width:0;flex:1}
.muted,.badge{font-size:var(--v2-text-sm);color:var(--v2-mut)}
.badge{color:var(--v2-brand);font-weight:700}
.tile,.exercise{padding:var(--v2-space-4);border-radius:var(--v2-radius-md);border:1px solid var(--v2-line)}
.tile.target{border-color:var(--v2-brand)}
.exercise{max-width:44rem;width:100%;margin-inline:auto}
.stem{font-size:var(--v2-text-lg);line-height:1.7}
.topics{grid-template-columns:minmax(0,1fr)}
.levels{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:var(--v2-space-1)}
.practice button{font:inherit;white-space:normal;line-height:1.4;margin:0;display:flex;justify-content:center;align-items:center;min-height:var(--v2-space-12);padding:var(--v2-space-2) var(--v2-space-3);background:var(--v2-card);border:1px solid var(--v2-line);border-radius:var(--v2-radius-md);color:var(--v2-ink);cursor:pointer}
.practice button::after{border:0}
.levels.single{justify-self:start;min-width:var(--v2-space-12)}
.practice .levels button{padding-inline:var(--v2-space-1)}
.practice button:focus-visible,.practice textarea:focus-visible{outline:2px solid var(--v2-brand);outline-offset:2px}
.practice button[aria-pressed=true],.practice button:hover:not(:disabled){background:var(--v2-soft);color:var(--v2-brand);box-shadow:inset 0 0 0 2px var(--v2-brand)}
.practice .primary{background:var(--v2-brand);color:var(--v2-inverse);font-weight:700}
.practice button:disabled{opacity:.58;cursor:default}
.assembled,.feedback,.warning{padding:var(--v2-space-3);background:var(--v2-soft);border-radius:var(--v2-radius-md)}
.assembled{justify-content:space-between}
.warning{background:var(--v2-warn-soft);color:var(--v2-warn)}
.practice textarea{width:100%;box-sizing:border-box;padding:var(--v2-space-3);font:inherit;line-height:1.6;border:1px solid var(--v2-line);border-radius:var(--v2-radius-md);color:var(--v2-ink);background:var(--v2-card);min-height:7rem}
.chips{display:flex;flex-wrap:wrap;gap:var(--v2-space-2)}
.answers button{justify-content:flex-start;text-align:left}
</style>
