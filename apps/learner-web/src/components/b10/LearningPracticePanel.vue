<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { B10VerifiedPracticeAssignment, B10VerifiedPracticeReceipt } from '@englishflow/contracts'
import { practiceAnswer, practiceCompletePath, practiceOpenPath, type VerifiedPracticeKind } from '@englishflow/api-client'
import { verifiedPracticeCopy } from '@englishflow/i18n/verified-practice'
import { ApiError, apiClient } from '../../api/client'
import { createClientId } from '../../platform/client-id'
import { useLearningUi } from '../../platform/learning-ui'
import { useSessionStore } from '../../stores/session'

const props = defineProps<{ kind: VerifiedPracticeKind; targetId: string }>()
const emit = defineEmits<{ saved: []; close: [] }>()
const session = useSessionStore()
const ui = useLearningUi()
const assignment = ref<B10VerifiedPracticeAssignment | null>(null)
const selected = ref('')
const sent = ref('')
const assessed = ref(false)
const receipt = ref<Pick<B10VerifiedPracticeReceipt, 'status' | 'scoreBucket' | 'effectiveQuality'> | null>(null)
const state = ref<'loading' | 'ready' | 'saving' | 'empty' | 'error' | 'saved'>('loading')
const openKey = createClientId('web-practice-open')
let generation = 0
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
    state.value = 'ready'
  } catch (error) {
    if (run !== generation) return
    state.value = error instanceof ApiError && (error.status === 404 || error.status === 410) ? 'empty' : 'error'
  }
}

async function submit(): Promise<void> {
  const practice = assignment.value
  if (!practice || state.value === 'saving' || receipt.value
      || (!assessed.value && !practice.question.options.some(option => option.optionId === selected.value))) return
  const run = generation
  const key = practice.completion.completionFactRef
  state.value = 'saving'
  try {
    if (!assessed.value) {
      if (!sent.value) sent.value = selected.value
      await apiClient.post('/assessment/sessions/' + encodeURIComponent(practice.sessionId) + '/attempts',
        practiceAnswer(practice, sent.value), { headers: { 'Idempotency-Key': 'answer-' + key } })
      if (run !== generation) return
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
  } catch {
    if (run === generation) state.value = 'error'
  }
}

watch(() => session.authGeneration, () => {
  generation += 1
  assignment.value = null
  receipt.value = null
  selected.value = ''
  sent.value = ''
  state.value = 'loading'
  emit('close')
})
onMounted(() => { void open() })
onUnmounted(() => { generation += 1 })
</script>

<template>
  <section class="verified-practice" :aria-label="copy(kind)" :data-practice-kind="kind" :data-practice-status="state">
    <header class="verified-practice__heading">
      <h3>{{ copy(kind) }}</h3>
      <button class="button button--secondary" type="button" data-close-practice @click="emit('close')">{{ copy('close') }}</button>
    </header>
    <p v-if="state === 'loading'" role="status">{{ copy('loading') }}</p>
    <p v-else-if="state === 'empty'" role="status">{{ copy(kind + 'Empty') }}</p>
    <div v-else-if="receipt" role="status" :data-practice-result="receipt.status" :data-score-bucket="receipt.scoreBucket">
      <p>{{ copy(receipt.status === 'RETRY_REQUIRED' ? 'retryRequired' : kind + 'Done') }}</p>
      <p v-if="receipt.scoreBucket">{{ copy(receipt.scoreBucket === 'FULL' ? 'correct' : 'incorrect') }}</p>
      <p v-if="receipt.effectiveQuality !== undefined" :data-effective-quality="receipt.effectiveQuality">{{ copy('score') }} {{ receipt.effectiveQuality }}/3</p>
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
.verified-practice__form { display: grid; justify-items: start; gap: 12px; }
.verified-practice fieldset { display: grid; gap: 8px; border: 0; padding: 0; margin: 0; }
.verified-practice legend { padding: 0 0 10px; font-weight: 600; }
.verified-practice label { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
</style>
