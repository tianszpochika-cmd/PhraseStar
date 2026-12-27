<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useSessionStore } from '../stores/session'
import { activeReview } from '../../../../packages/domain/src/local-practice/active-review'
import { reviewReminders } from '../../../../packages/domain/src/local-practice/review-reminders'
import { createClientId } from '../platform/client-id'
import { mobileApiClient } from '../api/client'
import { listB4Notifications } from '../api/b4'
import { mobileT } from '../platform/experience'
const label=(key:string)=>mobileT('verifiedPractice.'+key)
const reminders=reviewReminders({key:createClientId,
  request:(path,method,data,header)=>mobileApiClient.request(path,{method,data,header,timeout:20000}),
})
const notice=ref('')
const session=useSessionStore()
const local=import.meta.env.DEV && import.meta.env.VITE_LOCAL_REVIEW_REMINDERS==='1'
  && typeof window!=='undefined' && window.location.hostname==='127.0.0.1'
const owner=computed(()=>local && session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending
  ? session.identityRevision : null)
const signal=activeReview({
  service:reminders,
  today:()=>mobileApiClient.request('/learning/today'),
  inbox:listB4Notifications,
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
  <view v-if="notice" data-srs-signal role="status" class="srs-signal">
    <text>{{ label(notice) }}</text>
    <navigator v-if="notice==='reminderVocabulary'" url="/pages/settings/settings">{{ label('reminderGoInbox') }}</navigator>
  </view>
</template>

<style scoped>
.srs-signal { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:var(--v2-space-2); color:var(--v2-ink); font-size:var(--v2-text-sm); margin-block:var(--v2-space-2); }
.srs-signal navigator { display:inline-flex; align-items:center; min-block-size:2.75rem; color:var(--v2-brand); text-decoration:underline; }
</style>
