<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useSessionStore } from '../stores/session'
import { activeReview } from '../../../../packages/domain/src/local-practice/active-review'
import { reviewReminders } from '../../../../packages/domain/src/local-practice/review-reminders'
import { createClientId } from '../platform/client-id'
import { apiClient } from '../api/client'
import { listInboxMessages } from '../api/notifications'
import { RouterLink } from 'vue-router'
import { useLearningUi } from '../platform/learning-ui'
import { verifiedPracticeCopy } from '@englishflow/i18n/verified-practice'
const ui=useLearningUi()
const label=(key:string)=>verifiedPracticeCopy(ui.locale.value==='en-US')[key]
const reminders=reviewReminders({key:createClientId,
  request:(path,method,body,headers)=>apiClient.request(path,{method,body,headers}),
})
const notice=ref('')
const session=useSessionStore()
const local=import.meta.env.DEV && import.meta.env.VITE_LOCAL_REVIEW_REMINDERS==='1'
  && typeof window!=='undefined' && window.location.hostname==='127.0.0.1'
const owner=computed(()=>local && session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending
  ? session.authGeneration : null)
const signal=activeReview({
  service:reminders,
  today:()=>apiClient.get('/learning/today'),
  inbox:listInboxMessages,
  active:()=>owner.value!==null && !document.hidden,
  announce:key=>{ notice.value=key },
})
watch(owner,current=>{
  signal.clear()
  if(current!==null) signal.start()
},{immediate:true,flush:'sync'})
onBeforeUnmount(signal.clear)
</script>

<template>
  <p v-if="notice" data-srs-signal role="status" class="srs-signal">
    <span>{{ label(notice) }}</span>
    <RouterLink v-if="notice==='reminderVocabulary'" to="/messages">{{ label('reminderGoInbox') }}</RouterLink>
  </p>
</template>

<style scoped>
.srs-signal { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:var(--v2-space-2); color:var(--v2-ink); font-size:var(--v2-text-sm); margin-block:var(--v2-space-2); }
.srs-signal a { display:inline-flex; align-items:center; min-block-size:2.75rem; color:var(--v2-brand); text-decoration:underline; }
</style>
