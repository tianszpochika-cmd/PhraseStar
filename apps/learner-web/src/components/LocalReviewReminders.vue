<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { LocalReviewConsent } from '@englishflow/contracts'
import { verifiedPracticeCopy } from '@englishflow/i18n/verified-practice'
import { reviewReminders } from '../../../../packages/domain/src/local-practice/review-reminders'
import { ApiError, apiClient } from '../api/client'
import { createClientId } from '../platform/client-id'
import { useLearningUi } from '../platform/learning-ui'
import { useSessionStore } from '../stores/session'

const local = import.meta.env.DEV && import.meta.env.VITE_LOCAL_REVIEW_REMINDERS === '1'
const emit = defineEmits<{changed:[hiddenPrefix:string],withdraw:[hiddenPrefix:string]}>()
const ui = useLearningUi()
const copy = computed(() => verifiedPracticeCopy(ui.locale.value === 'en-US'))
const session = useSessionStore()
const state = ref<LocalReviewConsent | null>(null)
const busy = ref(false)
const message = ref('')
let epoch = 0
const reminder = reviewReminders({ key:createClientId,
  request: (path,method,body,headers) => apiClient.request(path,{method,body,headers}),
})
async function sync(change: boolean | 'srs' = false) {
  if (!local || busy.value) return
  busy.value = true
  const current = ++epoch
  message.value = ''
  if (change===true && state.value?.granted) emit('withdraw','lr-')
  if (change==='srs' && state.value?.includeSrs) emit('withdraw','lr-srs-')
  try {
    const value = change && state.value ? await reminder.choose(state.value,change==='srs') : await reminder.consent()
    if (epoch !== current) return
    state.value = value
    const result = await reminder.refresh(value)
    if (epoch !== current) return
    message.value = result
    if (value.available) emit('changed',!value.granted ? 'lr-' : !value.includeSrs ? 'lr-srs-' : '')
  } catch (error) {
    if (epoch !== current) return
    message.value = error instanceof ApiError && [401,403].includes(error.status) ? 'reminderDenied' : 'reminderError'
    emit('withdraw','lr-')
    if (change) state.value = null
  } finally { if (epoch === current) busy.value = false }
}
function clear() { epoch++; state.value = null; message.value = ''; busy.value = false }
watch(() => session.authGeneration, () => { clear(); emit('withdraw','lr-') })
onMounted(() => { void sync() })
onUnmounted(clear)
</script>
<template>
  <section v-if="local && (state?.available || !state && (busy || message))" class="info-card local-review-reminders" data-local-review>
    <h3>{{ state?.srsAvailable ? copy.reminderSrsTitle : copy.reminderTitle }}</h3>
    <p>{{ state?.srsAvailable ? copy.reminderSrsRule : copy.reminderRule }}</p>
    <div>
      <button v-if="state" type="button" class="button button--secondary" data-reminder-consent :disabled="busy"
        :aria-pressed="state.granted" @click="sync(true)">{{ state.granted ? copy.reminderRevoke : copy.reminderGrant }}</button>
      <button v-if="state?.srsAvailable" type="button" data-srs-consent class="button button--secondary"
        :aria-pressed="!!state.includeSrs" :disabled="busy" @click="sync('srs')">{{ state.includeSrs ? copy.reminderNarrow : state.granted ? copy.reminderExtend : copy.reminderBoth }}</button>
      <button v-if="state?.granted || !state" type="button" class="button button--ghost" data-reminder-refresh :disabled="busy" @click="sync()">{{ state?.includeSrs ? copy.reminderCheck : state ? copy.reminderRefresh : copy.retry }}</button>
    </div>
    <p v-if="busy || message" role="status">{{ busy ? copy.loading : copy[message] }}</p>
  </section>
</template>
<style scoped>
.local-review-reminders { display:grid; gap:var(--v2-space-3); margin-bottom:var(--v2-space-4); }
.local-review-reminders div { display:flex; flex-wrap:wrap; gap:var(--v2-space-2); }
.local-review-reminders h3,.local-review-reminders p { margin:0; }
</style>
