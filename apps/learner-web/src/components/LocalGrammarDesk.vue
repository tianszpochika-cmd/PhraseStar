<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { grammarCopy } from '@englishflow/i18n/local-grammar'
import { activeTopic, answerFor, bindGrammar, due, availableLevels, grammarDesk, type Mode, type Topic } from '../../../../packages/domain/src/local-grammar'
import { useSessionStore } from '../stores/session'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
import { useRouter } from 'vue-router'
const router=useRouter()
const {locale}=useLearningUi()

const props = withDefaults(defineProps<{mode?: Mode, initial?: string}>(),{mode:'practice'})
const account = useSessionStore()
const owner = account.userId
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
  allowed:()=>alive&&!document.hidden&&!!owner&&owner===account.userId
    && account.isLearningReady&&!account.learningConsentWithdrawn&&!account.deletionPending,
  send:(path,command,key)=>command
    ? apiClient.post(path,command,{headers:{'Idempotency-Key':key!}}) : apiClient.get(path)
})
function visit(entry:Topic) {
  void router.push({name:'b3-grammar',query:{ point:entry.topicCode }})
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
  <section class="practice" :data-grammar-lab="mode" :aria-busy="s.busy">
    <header class="bar spread">
      <div class="intro">
        <h2>{{ t.title }}</h2>
        <p class="muted">{{ practice ? t.note : t.summary }}</p>
      </div>
      <button v-if="!s.pending && !task" data-grammar-refresh :disabled="s.busy" @click="desk.reload()">{{ t.refresh }}</button>
    </header>
    <div v-if="s.error" class="bar warning" role="alert">
      <span>{{ t.errors[s.error] }}</span>
      <button v-if="s.error!=='invalid'" :disabled="s.busy" data-grammar-retry @click="desk.retry()">{{ t.retry }}</button>
    </div>
    <span v-if="s.busy" role="status">{{ t.loading }}</span>
    <template v-if="s.page">
      <article v-if="practice && topic && task" class="exercise" :data-grammar-kind="topic.kind">
        <div class="bar spread">
          <span class="badge">{{ topic.cefrLevel }} · {{ t.kind[topic.kind] }}</span>
          <span v-if="task.review" class="muted">{{ t.repair }}</span>
        </div>
        <strong>{{ topic.point }}</strong>
        <p class="stem" data-grammar-prompt>{{ task.exercise.prompt }}</p>
        <div v-if="task.feedback" class="feedback" data-grammar-feedback :data-correct="task.feedback.correct?'yes':'no'" role="status">
          <strong>{{ task.feedback.correct ? t.correct : t.wrong }} · {{ t.saved }}</strong>
          <span v-if="task.feedback.errorCategory">{{ t.label }} · {{ t.category[task.feedback.errorCategory] }}</span>
          <p>{{ t.reference }} · {{ task.feedback.example }}</p>
          <p>{{ t.reason }} · {{ task.feedback.explanation }}</p>
          <span v-if="topic.dueAt" class="muted">{{ t.stage[topic.reviewStage] }} · {{ due(s,topic) ? t.due : date(topic.dueAt) }}</span>
          <button class="primary" data-grammar-next :disabled="s.busy || s.pending" @click="desk.act('NEXT')">{{ t.finish }}</button>
        </div>
        <template v-else>
          <template v-if="topic.kind==='REORDER'">
            <p class="muted">{{ t.instruction }}</p>
            <div class="bar assembled">
              <span data-grammar-sentence>{{ labels }}</span>
              <button :disabled="s.busy||s.pending||!s.order.length" @click="s.order=[]">{{ t.reset }}</button>
            </div>
          </template>
          <div v-if="task.exercise.options" class="answers" :class="{chips:topic.kind==='REORDER'}">
            <button v-for="o in task.exercise.options" :key="o.id" :data-grammar-option="o.id"
              :aria-pressed="s.order.includes(o.id)||s.selected===o.id" :disabled="s.busy||s.pending" @click="desk.choose(o.id)">
              <span v-if="s.order.includes(o.id)">{{ s.order.indexOf(o.id)+1 }} · </span>{{ o.label }}
            </button>
          </div>
          <div v-else class="answer-box">
            <p class="muted">{{ t.tip }}</p>
            <textarea v-model="s.text" :disabled="s.busy || s.pending" :placeholder="t.answer" :aria-label="t.answer"
                maxlength="320" rows="3" data-grammar-text spellcheck="false" />
          </div>
          <div class="bar spread">
            <button data-grammar-leave :disabled="s.busy||s.pending" @click="desk.act('CLOSE')">{{ t.leave }}</button>
            <button class="primary" data-grammar-submit :disabled="!canSubmit" @click="desk.act('ANSWER')">{{ t.submit }}</button>
          </div>
        </template>
      </article>
      <template v-else>
        <div v-if="practice" class="levels" :class="{ single: levels.length === 1 }">
          <button v-for="grade in levels" :key="grade" :disabled="s.busy||s.pending" :data-grammar-grade="grade"
            :aria-pressed="grade===s.level" @click="s.level=grade">{{ grade }}</button>
        </div>
        <div v-else class="bar">
          <strong>{{ mode==='mistakes'?t.weak:t.history }} · {{ records.length }}</strong>
          <button v-if="topic" @click="visit(topic)">{{ t.resume }}</button>
        </div>
        <p v-if="!listed.length" class="muted">{{ practice?t.empty:mode==='mistakes'?t.noErrors:t.none }}</p>
        <div class="topics">
          <section v-for="item in listed" :key="item.topicCode" class="tile"
            :class="{target:initial===item.topicCode}" :data-grammar-topic="item.topicCode">
            <div class="bar spread">
              <span class="badge">{{ item.cefrLevel }} · {{ t.kind[item.kind] }}</span>
              <span v-if="item.answered" class="muted">{{ t.result }} · {{ item.correct }}/{{ item.answered }}</span>
            </div>
            <strong>{{ item.point }}</strong>
            <div v-if="!practice&&item.latest" class="result">
              <span>{{ item.latest.correct?t.correct:t.wrong }} · {{ date(item.latest.completedAt) }}</span>
              <span v-if="item.latest.errorCategory">{{ t.label }} · {{ t.category[item.latest.errorCategory] }}</span>
              <p class="muted">{{ item.latest.explanation }}</p>
            </div>
            <span v-if="item.dueAt" data-grammar-stage class="muted">{{ t.stage[item.reviewStage] }} · {{ due(s,item)?t.due:date(item.dueAt) }}</span>
            <span v-else-if="item.reviewStage==='COMPLETED'" class="muted">{{ t.done }}</span>
            <button v-if="practice" :disabled="s.busy||s.pending||!!item.dueAt&&!due(s,item)"
              :data-grammar-start="item.topicCode" @click="desk.act(item.dueAt?'REVIEW':'OPEN',item)">
              {{ !item.dueAt?t.practice:due(s,item)?t.repair:t.later }}
            </button>
            <button v-else :data-grammar-link="item.topicCode" @click="visit(item)">{{ t.open }}</button>
          </section>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.practice,.feedback,.tile,.exercise,.topics,.answers,.result,.answer-box{box-sizing:border-box;display:grid;gap:var(--v2-space-3);align-content:start;min-width:0;overflow-wrap:anywhere;color:var(--v2-ink);line-height:1.65}
.practice{font-size:var(--v2-text-md);padding:var(--v2-space-4);background:var(--v2-card);border-radius:var(--v2-radius-lg);border:1px solid var(--v2-line);margin-block:var(--v2-space-3)}
.practice p,.practice h2{margin:0}
.practice h2{font-size:var(--v2-text-lg);font-weight:700}
.practice strong{font-weight:700}
.bar{display:flex;align-items:center;flex-wrap:wrap;gap:var(--v2-space-2)}
.spread{justify-content:space-between}
.intro{min-width:0;flex:1}
.muted,.badge{font-size:var(--v2-text-sm);color:var(--v2-mut)}
.badge{color:var(--v2-brand);font-weight:700}
.tile,.exercise{padding:var(--v2-space-4);border-radius:var(--v2-radius-md);border:1px solid var(--v2-line)}
.tile.target{border-color:var(--v2-brand)}
.exercise{max-width:44rem;width:100%;margin-inline:auto}
.stem{font-size:var(--v2-text-lg);line-height:1.7}
.topics{grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr))}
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
