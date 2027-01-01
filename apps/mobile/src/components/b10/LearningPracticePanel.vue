<script setup lang="ts">
import AppIcon from '../AppIcon.vue'
import StarBurst from '../StarBurst.vue'
import StarArt from '../StarArt.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { B10VerifiedPracticeAssignment } from '@englishflow/contracts'
import {
  attemptReportId, practiceAnswer, practiceCompletePath, practiceExplanation, practiceOpenPath, readPracticeReview,
  type PracticeReview, type VerifiedPracticeKind,
} from '@englishflow/api-client'
import { mobileApiClient, MobileApiError } from '../../api/client'
import { mobileT } from '../../platform/experience'
import { mobileI18n } from '../../platform/v2-foundation'
import { scrollPage } from '../../platform/touch'
import { createClientId } from '../../platform/client-id'
import type { PracticeActivityReceipt } from '@englishflow/contracts'
import { browserAccountClock, localTimerEnabled, type TimerView } from '../../platform/account-clock'
import { useSessionStore } from '../../stores/session'

interface Receipt { status: string; scoreBucket?: string; effectiveQuality?: number }
const props = defineProps<{ kind: VerifiedPracticeKind; targetId: string; hasNext?: boolean }>()
const emit = defineEmits<{ saved: [receipt: Receipt]; close: []; next: []; empty: [] }>()
const session = useSessionStore()
const assignment = ref<B10VerifiedPracticeAssignment | null>(null)
const selection = ref('')
const submitted = ref('')
const assessed = ref(false)
const receipt = ref<Receipt | null>(null)
const status = ref<'loading' | 'ready' | 'saving' | 'empty' | 'error' | 'saved'>('loading')
const review = ref<PracticeReview | null>(null)
const passed = computed(() => review.value ? review.value.correct : receipt.value?.scoreBucket === 'FULL')
const explaining = ref(false)
let reportId = ''
const openKey = createClientId('practice-open')
let generation = 0
const timerView = ref<TimerView>({status:'idle',seconds:0})
let timer: ReturnType<typeof browserAccountClock> | null = null
function bindTimer(round: B10VerifiedPracticeAssignment) {
  timer?.discard()
  timer = null
  if (!localTimerEnabled || round.assessed) return
  const owner = session.identityRevision
  timerView.value = {status:'idle',seconds:0}
  timer = browserAccountClock(timerView.value, round.completion.completionFactRef,
    async (signal,key,recover) => (await mobileApiClient.request<{ data: PracticeActivityReceipt }>('/learning/stats/study-time' + (recover ? '?recover=true' : ''), {
      method:'POST', data:signal, header:{'Idempotency-Key':key},
    })).data,
    () => session.identityRevision === owner)
}
watch(selection, value => { if (value) timer?.activity() })

const copy = (key: string): string => mobileT('verifiedPractice.' + key)

async function open(): Promise<void> {
  const run = ++generation
  status.value = 'loading'
  try {
    const response = await mobileApiClient.request<{ data: B10VerifiedPracticeAssignment }>(
      practiceOpenPath(props.kind, props.targetId),
      { method: 'POST', data: {}, header: { 'Idempotency-Key': openKey } },
    )
    if (run !== generation) return
    assignment.value = response.data
    assessed.value = response.data.assessed
    bindTimer(response.data)
    status.value = 'ready'
  } catch (error) {
    if (run !== generation) return
    status.value = error instanceof MobileApiError && (error.status === 404 || error.status === 410) ? 'empty' : 'error'
    if (status.value === 'empty') emit('empty')
  }
}

/** The result is shown first. The explanation follows and never blocks it. */
async function explain(run: number, practice: B10VerifiedPracticeAssignment): Promise<void> {
  explaining.value = true
  const found = await readPracticeReview(path => mobileApiClient.request<unknown>(path),
    practice.sessionId, String(practice.question.itemId), reportId).catch(() => null)
  if (run !== generation) return
  review.value = found
  explaining.value = false
}

async function submit(): Promise<void> {
  const round = assignment.value
  if (!round || status.value === 'saving' || status.value === 'saved'
      || (!assessed.value && !round.question.options.some(option => option.optionId === selection.value))) return
  const run = generation
  const ref = round.completion.completionFactRef
  status.value = 'saving'
  try {
    if (timer) {
      await timer.finish()
      timer = null
      if (run !== generation || assignment.value !== round) return
    }
    if (!assessed.value) {
      if (!submitted.value) submitted.value = selection.value
      const attempt = await mobileApiClient.request<unknown>('/assessment/sessions/' + encodeURIComponent(round.sessionId) + '/attempts', {
        method: 'POST',
        header: { 'Idempotency-Key': 'answer-' + ref },
        data: practiceAnswer(round, submitted.value),
      })
      if (run !== generation) return
      reportId = attemptReportId(attempt)
      assessed.value = true
    }
    const path = practiceCompletePath(props.kind, round.targetId)
    const result = await mobileApiClient.request<{ data: Receipt }>(path, {
      method: 'POST', data: round.completion, header: { 'Idempotency-Key': 'settle-' + ref },
    })
    if (run !== generation) return
    receipt.value = result.data
    status.value = 'saved'
    emit('saved', result.data)
    void explain(run, round)
  } catch {
    if (run === generation) status.value = 'error'
  }
}

watch(() => session.identityRevision, () => {
  timer?.discard()
  timer = null
  generation += 1
  assignment.value = null
  receipt.value = null
  review.value = null
  selection.value = ''
  submitted.value = ''
  status.value = 'loading'
  emit('close')
})
onMounted(() => { scrollPage({ scrollTop: 0 }); void open() })
onUnmounted(() => { generation += 1; void timer?.finish() })
</script>

<template>
  <view class="verified-practice" :data-practice-kind="kind" :data-practice-status="status">
    <view class="verified-practice-head">
      <text class="verified-practice-title">{{ copy(kind) }}</text>
      <button type="button" class="verified-practice-close" @click="emit('close')"><AppIcon name="x" :size="18" />{{ copy('close') }}</button>
    </view>
    <text v-if="status === 'loading'" role="status">{{ copy('loading') }}</text>
    <view v-else-if="status === 'empty'" class="star-state" role="status"><StarArt name="day" :size="132" live /><text>{{ copy(kind + 'Empty') }}</text></view>
    <view v-else-if="receipt" role="status" :data-practice-result="receipt.status" :data-score-bucket="receipt.scoreBucket">
      <view v-if="review || receipt.scoreBucket" class="verified-practice-art" :class="passed ? 'is-right' : 'is-wrong'"><StarArt :name="passed ? 'done' : 'review'" :size="112" live /><StarBurst v-if="passed" /></view>
      <text>{{ copy(receipt.status === 'RETRY_REQUIRED' ? 'retryRequired' : kind + 'Done') }}</text>
      <text v-if="review || receipt.scoreBucket" class="verified-practice-feedback verified-practice-result" :data-correct="passed">{{ copy(passed ? 'correct' : 'incorrect') }}</text>
      <text v-if="assignment" class="verified-practice-feedback verified-practice-title">{{ assignment.question.stem }}</text>
      <text v-if="explaining" class="verified-practice-feedback">{{ copy('explaining') }}</text>
      <view v-else-if="review" data-practice-review>
        <text v-if="!review.correct" class="verified-practice-feedback">{{ copy('chosen') }} {{ review.chosen }}</text>
        <text class="verified-practice-feedback">{{ copy('answer') }} {{ review.answer }}</text>
      </view>
      <text v-if="!explaining" class="verified-practice-feedback" data-practice-explanation>{{ review ? practiceExplanation(review, mobileI18n.locale) ?? copy('noExplanation') : copy('reviewUnavailable') }}</text>
      <text v-if="receipt.effectiveQuality !== undefined" class="verified-practice-feedback" :data-effective-quality="receipt.effectiveQuality">
        {{ copy('score') }} {{ receipt.effectiveQuality }}/3
      </text>
      <button v-if="hasNext" type="button" class="verified-practice-submit verified-practice-next" data-next-practice @click="emit('next')">{{ copy('next') }}<AppIcon name="arrow" :size="18" /></button>
      <slot v-else name="finished" />
    </view>
    <view v-else-if="assignment" class="verified-practice-question">
      <button v-if="timer && status==='ready' && !assessed" class="verified-practice-close" type="button"
        :data-account-time="timerView.status" @click="timer.toggle()">
        {{ copy('clock_' + timerView.status) }} · {{ timerView.seconds }} {{ copy('creditedSeconds') }}
      </button>
      <template v-if="!assessed">
        <text data-practice-stem>{{ assignment.question.stem }}</text>
        <button v-for="(option, at) in assignment.question.options" :key="option.optionId" type="button"
          class="verified-practice-option" :data-answer-option="option.optionId"
          :aria-pressed="selection === option.optionId" :disabled="status === 'saving' || !!submitted"
          @click="selection = option.optionId"><view class="verified-practice-key" aria-hidden="true">{{ String.fromCharCode(65 + at) }}</view><text>{{ option.label }}</text></button>
      </template>
      <text v-if="status === 'error'" role="alert">{{ copy('writeFailed') }}</text>
      <button type="button" data-submit-practice class="verified-practice-submit"
        :disabled="status === 'saving' || (!assessed && !selection)" @click="submit"><AppIcon name="check" :size="18" />{{ copy(status === 'saving' ? 'saving' : assessed ? 'save' : 'submit') }}</button>
    </view>
    <view v-else-if="status === 'error'" class="verified-practice-question">
      <text role="alert">{{ copy('loadFailed') }}</text>
      <button type="button" class="verified-practice-submit" @click="open"><AppIcon name="refresh" :size="18" />{{ copy('retry') }}</button>
    </view>
  </view>
</template>

<style scoped>
.verified-practice { display: grid; gap: 14px; width: 100%; min-width: 0; margin: 12px 0; padding: 16px; box-sizing: border-box; color: var(--v2-ink); background: var(--v2-card); border: 1px solid var(--v2-line); border-radius: 16px; }
.verified-practice-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.verified-practice-title { font-size: 17px; font-weight: 700; }
.verified-practice-question { display: grid; gap: 8px; }
.verified-practice-feedback { display: block; margin-top: 6px; }
.verified-practice-result { color: var(--v2-bad); font-weight: 700; }
.verified-practice-result[data-correct='true'] { color: var(--v2-ok); }
.verified-practice-next { width: 100%; margin-top: 20px; }
.verified-practice-option, .verified-practice-submit, .verified-practice-close { display: flex; align-items: center; justify-content: center; min-height: 44px; margin: 0; padding: 5px 12px; font: inherit; color: inherit; border: 1px solid var(--v2-line); border-radius: 10px; background: transparent; }
.verified-practice-option { justify-content: flex-start; gap: 12px; min-height: 58px; padding: 12px 16px; border: 2px solid transparent; border-radius: 16px; background: var(--ios-fill); text-align: left; }
.verified-practice-key { display: flex; flex: 0 0 28px; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: var(--ios-fill); color: var(--ios-accent); font-size: 14px; font-weight: 700; }
.verified-practice-option[aria-pressed='true'] .verified-practice-key { background: var(--ios-accent-fill); color: var(--ios-on-accent); }
.verified-practice-art { position: relative; width: 112px; margin: 0 auto 6px; }
.verified-practice-option::after, .verified-practice-submit::after, .verified-practice-close::after { border: 0; }
.verified-practice-option[aria-pressed='true'] { border-color: var(--ios-accent); background: var(--ios-violet-soft); font-weight: 650; }
.verified-practice-submit { gap: 8px; min-height: 52px; margin-top: 8px; border-color: transparent; border-radius: 26px; color: var(--ios-on-accent); background: var(--ios-accent-fill); font-weight: 700; }
.verified-practice-submit[disabled] { opacity: .5; }
.verified-practice-option:focus-visible, .verified-practice-close:focus-visible { outline: 2px solid currentColor; }
.verified-practice-submit:focus-visible { outline: 3px solid var(--ios-accent); outline-offset: 3px; }
</style>
