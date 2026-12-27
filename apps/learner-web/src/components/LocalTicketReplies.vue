<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from 'vue'
import { localTicketCopy } from '@englishflow/i18n/local-ticket'
import { bindReplies, initialReplies } from '../../../../packages/domain/src/local-ticket-replies'
import { useSessionStore } from '../stores/session'
import { useRouter } from 'vue-router'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'

const router = useRouter()
const { locale } = useLearningUi()
const open = (ticketId:string) => router.push({ path:'/support',query:{reply:ticketId} })
const copy = computed(() => localTicketCopy(locale.value))
const enabled = import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORT_FILES === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
const session = useSessionStore()
const owner = computed(() => enabled && session.isAuthenticated && !session.learningConsentWithdrawn && !session.deletionPending
  ? session.authGeneration : null)
const panel = reactive(initialReplies())
const flow = bindReplies(panel, path => apiClient.get(path))
watch(owner, revision => {
  flow.reset()
  if (revision !== null) void flow.read()
}, { immediate:true, flush:'sync' })
onBeforeUnmount(flow.reset)
</script>

<template>
  <section v-if="owner !== null" class="info-card local-replies" data-local-replies :aria-label="copy.inbox">
    <div class="reply-line">
      <h3 class="reply-title">{{ copy.inbox }}</h3>
      <button class="button" data-refresh-replies :disabled="panel.busy" @click="flow.read()">{{ copy.refresh }}</button>
    </div>
    <span>{{ copy.inboxNote }}</span>
    <span v-if="panel.error" role="alert" data-reply-error>{{ copy[panel.error] }}</span>
    <span v-else-if="panel.busy" role="status">{{ copy.loading }}</span>
    <span v-else-if="!panel.rows.length" data-reply-empty>{{ panel.cursor ? copy.pageClear : copy.clear }}</span>
    <div v-for="row in panel.rows" :key="row.ticketId" class="reply-line" :data-reply-ticket="row.ticketId">
      <span>#{{ row.ticketId.slice(0,8) }} · {{ copy.unread }} {{ row.unreadReplies }}</span>
      <button class="button" data-open-reply :aria-label="copy.view+' #'+row.ticketId.slice(0,8)" @click="open(row.ticketId)">{{ copy.view }}</button>
    </div>
    <button v-if="panel.cursor" class="button" :disabled="panel.busy" @click="flow.read(true)">{{ copy.more }}</button>
  </section>
</template>

<style scoped>
.local-replies { display:grid; gap:var(--v2-space-3,1em); min-width:0; overflow-wrap:anywhere; }
.reply-title { font-weight:600; margin:0; }
.reply-line { display:flex; gap:var(--v2-space-2,.6em); justify-content:space-between; align-items:center; flex-wrap:wrap; }

</style>
