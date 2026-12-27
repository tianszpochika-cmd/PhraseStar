<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { LocalReviewConsent } from '@englishflow/contracts'
import { reviewReminders } from '../../../../packages/domain/src/local-practice/review-reminders'
import { listB4Notifications, readB4Notification } from '../api/b4'
import { MobileApiError, mobileApiClient } from '../api/client'
import { createClientId } from '../platform/client-id'
import { mobileT } from '../platform/experience'
import { useSessionStore } from '../stores/session'
import AppIcon from './AppIcon.vue'

const local = import.meta.env.DEV && import.meta.env.VITE_LOCAL_REVIEW_REMINDERS === '1'
const session = useSessionStore()
const state = ref<LocalReviewConsent | null>(null)
const busy = ref(false)
const message = ref('')
const items = ref<Array<{messageId:string; read:boolean}>>([])
const t = (key:string) => mobileT('verifiedPractice.' + key)
let epoch = 0
const reminder = reviewReminders({key:createClientId,
  request: (path,method,data,header) => mobileApiClient.request(path,{method,data,header,timeout:20000}),
})
async function sync(action:'load'|'change'|'srs'|'read' = 'load', id?:string) {
  if (!local || busy.value) return
  const current = ++epoch
  busy.value = true
  message.value = ''
  if (action==='change' && state.value?.granted) items.value=[]
  if (action==='srs' && state.value?.includeSrs) items.value=items.value.filter(item=>!item.messageId.startsWith('lr-srs-'))
  try {
    if (action === 'read' && id && items.value.some(item => !item.read && item.messageId === id)) await readB4Notification(id)
    const value = (action === 'change' || action === 'srs') && state.value
      ? await reminder.choose(state.value,action==='srs') : await reminder.consent()
    if (epoch !== current) return
    state.value = value
    if (!value.available || !value.granted) { items.value = []; return }
    const notice = action === 'read' ? '' : await reminder.refresh(value)
    const rows = await listB4Notifications()
    if (epoch !== current) return
    if (!Array.isArray(rows)) throw new Error('invalid inbox')
    items.value = rows.flatMap(row => row && typeof row === 'object' && typeof row.messageId === 'string'
      && row.messageId.startsWith('lr-') && typeof row.read === 'boolean'
      && (value.includeSrs || !row.messageId.startsWith('lr-srs-'))
      ? [{messageId:row.messageId,read:row.read}] : [])
    message.value = items.value.length ? '' : notice
  } catch(error) {
    if (epoch !== current) return
    items.value = []
    message.value = error instanceof MobileApiError && [401,403].includes(error.status) ? 'reminderDenied' : 'reminderError'
    if (action === 'change' || action === 'srs') state.value = null
  } finally { if (epoch === current) busy.value = false }
}
function clear() { epoch++; items.value = []; state.value = null; message.value = ''; busy.value = false }
watch(() => session.identityRevision, clear)
onMounted(() => { void sync() })
onUnmounted(clear)
</script>
<template>
  <view v-if="local && (state?.available || !state && (busy || message))" class="local-review-reminders" data-local-review>
    <text class="heading">{{ t(state?.srsAvailable?'reminderSrsTitle':'reminderTitle') }}</text>
    <text>{{ t(state?.srsAvailable?'reminderSrsRule':'reminderRule') }}</text>
    <button v-if="state" type="button" data-reminder-consent :aria-pressed="state.granted" :disabled="busy" @click="sync('change')">
      <AppIcon name="bell" :size="18" />{{ t(state.granted ? 'reminderRevoke' : 'reminderGrant') }}
    </button>
    <button v-if="state?.srsAvailable" type="button" data-srs-consent :disabled="busy" :aria-pressed="!!state.includeSrs" @click="sync('srs')">
      {{ t(state.includeSrs?'reminderNarrow':state.granted?'reminderExtend':'reminderBoth') }}
    </button>
    <button v-if="state?.granted || !state" type="button" data-reminder-refresh :disabled="busy" @click="sync()">
      <AppIcon name="refresh" :size="18" />{{ t(state?.includeSrs?'reminderCheck':state?'reminderRefresh':'retry') }}
    </button>
    <text v-if="busy || message" role="status">{{ t(busy ? 'loading' : message) }}</text>
    <view v-for="item in items" :key="item.messageId" class="reminder" :data-review-message="String(item.read)">
      <text class="heading" :data-local-review-type="item.messageId.startsWith('lr-srs-')?'SRS':'FOLLOWUP'">{{ t(item.messageId.startsWith('lr-srs-')?'reminderVocabulary':'reminderReady') }}</text>
      <navigator url="/pages/today/today">{{ t('reminderGo') }}</navigator>
      <text v-if="item.read">{{ t('reminderReadDone') }}</text>
      <button v-else type="button" :disabled="busy" @click="sync('read',item.messageId)"><AppIcon name="bell" :size="18" />{{ t('reminderRead') }}</button>
    </view>
  </view>
</template>
<style scoped>
.local-review-reminders,.reminder { display:grid; gap:var(--v2-space-2); margin-block:var(--v2-space-3); font-size:var(--v2-text-sm); color:var(--v2-mut); }
.heading { color:var(--v2-ink); font-weight:600; }
.local-review-reminders button,.local-review-reminders navigator { display:flex; align-items:center; justify-content:center; gap:var(--v2-space-2); padding:var(--v2-space-3); border:1px solid var(--v2-line); border-radius:var(--v2-space-3); background:var(--v2-card); color:var(--v2-brand); font:inherit; }
</style>
