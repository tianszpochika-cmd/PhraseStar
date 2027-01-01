<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { B10VerifiedPracticeAssignment, B10VerifiedPracticeReceipt } from '@englishflow/contracts'
import {
  attemptReportId, practiceAnswer, practiceCompletePath, practiceExplanation, practiceOpenPath, readPracticeReview,
  type PracticeReview, type VerifiedPracticeKind,
} from '@englishflow/api-client'
import { verifiedPracticeCopy } from '@englishflow/i18n/verified-practice'
import { ApiError, apiClient } from '../../api/client'
import { createClientId } from '../../platform/client-id'
import { useLearningUi } from '../../platform/learning-ui'
import type { PracticeActivityReceipt } from '@englishflow/contracts'
import { browserAccountClock, type TimerView } from '../../../../../packages/domain/src/local-practice/browser-account-clock'
import { useSessionStore } from '../../stores/session'

const props = defineProps<{ kind: VerifiedPracticeKind; targetId: string; hasNext?: boolean }>()
const emit = defineEmits<{ saved: []; close: []; next: []; empty: [] }>()
const session = useSessionStore()
const ui = useLearningUi()
const assignment = ref<B10VerifiedPracticeAssignment | null>(null)
const selected = ref('')
const sent = ref('')
const assessed = ref(false)
const receipt = ref<Pick<B10VerifiedPracticeReceipt, 'status' | 'scoreBucket' | 'effectiveQuality'> | null>(null)
const state = ref<'loading' | 'ready' | 'saving' | 'empty' | 'error' | 'saved'>('loading')
const review = ref<PracticeReview | null>(null)
const explaining = ref(false)
let reportId = ''
const openKey = createClientId('web-practice-open')
let generation = 0
const timerView = ref<TimerView>({status:'idle',seconds:0})
let timer: ReturnType<typeof browserAccountClock> | null = null
function bindTimer(round: B10VerifiedPracticeAssignment) {
  timer?.discard()
  timer = null
  if (!import.meta.env.DEV || import.meta.env.VITE_LOCAL_STUDY_TIME !== '1' || round.assessed ||
      typeof window === 'undefined' || window.location.hostname !== '127.0.0.1') return
  const owner = session.authGeneration
  timerView.value = {status:'idle',seconds:0}
  timer = browserAccountClock(timerView.value, round.completion.completionFactRef,
    async (signal,key,recover) => (await apiClient.post<{ data: PracticeActivityReceipt }>('/learning/stats/study-time' + (recover ? '?recover=true' : ''),
      signal, {headers:{'Idempotency-Key':key}})).data,
    () => session.authGeneration === owner)
}
watch(selected, value => { if (value) timer?.activity() })
const copy = (key: string) => verifiedPracticeCopy(ui.locale.value === 'en-US')[key]

async function open(): Promise<void> {
  const run = ++generation
  state.value = 'loading'
  try {
    const { data } = await apiClient.post<{ data: B10VerifiedPracticeAssignment }>(
      practiceOpenPath(props.kind, props.targetId), {}, { headers: { 'Idempotency-Key': openKey } },
    )
    if (run !== generation) return
    assignment.value = data
    assessed.value = data.assessed
    bindTimer(data)
    state.value = 'ready'
  } catch (error) {
    if (run !== generation) return
    state.value = error instanceof ApiError && (error.status === 404 || error.status === 410) ? 'empty' : 'error'
    if (state.value === 'empty') emit('empty')
  }
}

/** The result is shown first. The explanation follows and never blocks it. */
async function explain(run: number, practice: B10VerifiedPracticeAssignment): Promise<void> {
  explaining.value = true
  const found = await readPracticeReview(path => apiClient.get<unknown>(path),
    practice.sessionId, String(practice.question.itemId), reportId).catch(() => null)
  if (run !== generation) return
  review.value = found
  explaining.value = false
}

async function submit(): Promise<void> {
  const practice = assignment.value
  if (!practice || state.value === 'saving' || receipt.value
      || (!assessed.value && !practice.question.options.some(option => option.optionId === selected.value))) return
  const run = generation
  const key = practice.completion.completionFactRef
  state.value = 'saving'
  try {
    if (timer) {
      await timer.finish()
      timer = null
      if (run !== generation || assignment.value !== practice) return
    }
    if (!assessed.value) {
      if (!sent.value) sent.value = selected.value
      const attempt = await apiClient.post<unknown>('/assessment/sessions/' + encodeURIComponent(practice.sessionId) + '/attempts',
        practiceAnswer(practice, sent.value), { headers: { 'Idempotency-Key': 'answer-' + key } })
      if (run !== generation) return
      reportId = attemptReportId(attempt)
      assessed.value = true
    }
    const { data } = await apiClient.post<{ data: B10VerifiedPracticeReceipt }>(
      practiceCompletePath(props.kind, practice.targetId), practice.completion,
      { headers: { 'Idempotency-Key': 'settle-' + key } },
    )
    if (run !== generation) return
    const statusValid = props.kind === 'repair' ? data.status === 'PASSED' || data.status === 'RETRY_REQUIRED' : data.status === 'COMPLETED'
    if (!statusValid) {
      state.value = 'error'
      return
    }
    receipt.value = data
    state.value = 'saved'
    emit('saved')
    void explain(run, practice)
  } catch {
    if (run === generation) state.value = 'error'
  }
}

watch(() => session.authGeneration, () => {
  timer?.discard()
  timer = null
  generation += 1
  assignment.value = null
  receipt.value = null
  review.value = null
  selected.value = ''
  sent.value = ''
  state.value = 'loading'
  emit('close')
})
onMounted(() => { void open() })
onUnmounted(() => { generation += 1; void timer?.finish() })
</script>

<template>
  <section class="verified-practice" :aria-label="copy(kind)" :data-practice-kind="kind" :data-practice-status="state">
    <header class="verified-practice__heading">
      <h3>{{ copy(kind) }}</h3>
      <button class="button button--secondary" type="button" data-close-practice @click="emit('close')">{{ copy('close') }}</button>
    </header>
    <button v-if="timer && state==='ready' && !assessed" type="button" class="button button--secondary"
      :data-account-time="timerView.status" @click="timer.toggle()">
      {{ copy('clock_' + timerView.status) }} · {{ timerView.seconds }} {{ copy('creditedSeconds') }}
    </button>
    <p v-if="state === 'loading'" role="status">{{ copy('loading') }}</p>
    <p v-else-if="state === 'empty'" role="status">{{ copy(kind + 'Empty') }}</p>
    <div v-else-if="receipt" class="verified-practice__form" role="status" :data-practice-result="receipt.status" :data-score-bucket="receipt.scoreBucket">
      <p>{{ copy(receipt.status === 'RETRY_REQUIRED' ? 'retryRequired' : kind + 'Done') }}</p>
      <p v-if="review || receipt.scoreBucket" class="verified-practice__result" :data-correct="review ? review.correct : receipt.scoreBucket === 'FULL'">
        {{ copy((review ? review.correct : receipt.scoreBucket === 'FULL') ? 'correct' : 'incorrect') }}
      </p>
      <p v-if="assignment" class="verified-practice__stem" lang="en">{{ assignment.question.stem }}</p>
      <p v-if="explaining">{{ copy('explaining') }}</p>
      <dl v-else-if="review" data-practice-review>
        <div v-if="!review.correct"><dt>{{ copy('chosen') }}</dt><dd lang="en">{{ review.chosen }}</dd></div>
        <div><dt>{{ copy('answer') }}</dt><dd lang="en">{{ review.answer }}</dd></div>
      </dl>
      <p v-if="!explaining" data-practice-explanation>{{ review ? practiceExplanation(review, ui.locale.value) ?? copy('noExplanation') : copy('reviewUnavailable') }}</p>
      <p v-if="receipt.effectiveQuality !== undefined" :data-effective-quality="receipt.effectiveQuality">{{ copy('score') }} {{ receipt.effectiveQuality }}/3</p>
      <button v-if="hasNext" type="button" class="button button--primary" data-next-practice @click="emit('next')">{{ copy('next') }}</button>
    </div>
    <form v-else-if="assignment" class="verified-practice__form" @submit.prevent="submit">
      <fieldset v-if="!assessed" :disabled="state === 'saving' || !!sent">
        <legend data-practice-stem>{{ assignment.question.stem }}</legend>
        <label v-for="option in assignment.question.options" :key="option.optionId">
          <input v-model="selected" name="verified-answer" type="radio" :value="option.optionId" :data-answer-option="option.optionId">
          {{ option.label }}
        </label>
      </fieldset>
      <p v-if="state === 'error'" role="alert">{{ copy('writeFailed') }}</p>
      <button type="submit" class="button button--primary" data-submit-practice :disabled="state === 'saving' || (!assessed && !selected)">
        {{ copy(state === 'saving' ? 'saving' : assessed ? 'save' : 'submit') }}
      </button>
    </form>
    <div v-else-if="state === 'error'">
      <p role="alert">{{ copy('loadFailed') }}</p>
      <button class="button button--secondary" type="button" @click="open">{{ copy('retry') }}</button>
    </div>
  </section>
</template>

<style scoped>
.verified-practice { display: grid; gap: 16px; padding: 20px; color: var(--v2-ink); background: var(--v2-card); border: 1px solid var(--v2-line); border-radius: var(--v2-radius-md); }
.verified-practice__heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
.verified-practice__heading h3, .verified-practice p { margin: 0; }
.verified-practice__result { font-weight: 700; color: var(--v2-bad); }
.verified-practice__result[data-correct='true'] { color: var(--v2-ok); }
.verified-practice__stem { font-weight: 600; }
.verified-practice dl { display: flex; flex-wrap: wrap; gap: var(--v2-space-2) var(--v2-space-6); margin: 0; }
.verified-practice dl div { display: flex; gap: var(--v2-space-2); }
.verified-practice dt { color: var(--v2-mut); }
.verified-practice dd { margin: 0; font-weight: 600; }
.verified-practice__form { display: grid; justify-items: start; gap: 12px; }
.verified-practice fieldset { display: grid; gap: 8px; border: 0; padding: 0; margin: 0; }
.verified-practice legend { padding: 0 0 10px; font-weight: 600; }
.verified-practice fieldset { width: 100%; }
.verified-practice label { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 10px 16px; border: 1px solid var(--v2-line); border-radius: var(--v2-radius-md); cursor: pointer; }
.verified-practice label:hover { border-color: var(--v2-brand); }
.verified-practice label:has(input:checked) { border-color: var(--v2-brand); background: var(--v2-soft); font-weight: 600; }
.verified-practice label:has(input:focus-visible) { outline: 2px solid var(--v2-brand); outline-offset: 2px; }
.verified-practice label input { accent-color: var(--v2-brand); }
</style>
