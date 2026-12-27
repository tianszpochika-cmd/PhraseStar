<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from 'vue'
import { localTicketCopy } from '@englishflow/i18n/local-ticket'
import { bindReplies, initialReplies } from '../../../../packages/domain/src/local-ticket-replies'
import { useSessionStore } from '../stores/session'
import { mobileApiClient } from '../api/client'
import { b10UiLocale as locale } from '../platform/b10-foundation'
import { openUniPage } from '../platform/uni-runtime'

const open = (ticketId:string) => openUniPage('/pages/support/support?reply=' + encodeURIComponent(ticketId))
const copy = computed(() => localTicketCopy(locale.value))
const enabled = import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORT_FILES === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
const session = useSessionStore()
const owner = computed(() => enabled && session.isAuthenticated && !session.learningConsentWithdrawn && !session.deletionPending
  ? session.identityRevision : null)
const panel = reactive(initialReplies())
const flow = bindReplies(panel, path => mobileApiClient.request(path))
watch(owner, revision => {
  flow.reset()
  if (revision !== null) void flow.read()
}, { immediate:true, flush:'sync' })
onBeforeUnmount(flow.reset)
</script>

<template>
  <view v-if="owner !== null" class="local-replies" data-local-replies :aria-label="copy.inbox">
    <view class="reply-line">
      <text role="heading" aria-level="3" class="reply-title">{{ copy.inbox }}</text>
      <button class="button" data-refresh-replies :disabled="panel.busy" @click="flow.read()">{{ copy.refresh }}</button>
    </view>
    <text>{{ copy.inboxNote }}</text>
    <text v-if="panel.error" role="alert" data-reply-error>{{ copy[panel.error] }}</text>
    <text v-else-if="panel.busy" role="status">{{ copy.loading }}</text>
    <text v-else-if="!panel.rows.length" data-reply-empty>{{ panel.cursor ? copy.pageClear : copy.clear }}</text>
    <view v-for="row in panel.rows" :key="row.ticketId" class="reply-line" :data-reply-ticket="row.ticketId">
      <text>#{{ row.ticketId.slice(0,8) }} · {{ copy.unread }} {{ row.unreadReplies }}</text>
      <button class="button" data-open-reply :aria-label="copy.view+' #'+row.ticketId.slice(0,8)" @click="open(row.ticketId)">{{ copy.view }}</button>
    </view>
    <button v-if="panel.cursor" class="button" :disabled="panel.busy" @click="flow.read(true)">{{ copy.more }}</button>
  </view>
</template>

<style scoped>
.local-replies { display:grid; gap:var(--v2-space-3,1em); min-width:0; overflow-wrap:anywhere; }
.reply-title { font-weight:600; margin:0; }
.reply-line { display:flex; gap:var(--v2-space-2,.6em); justify-content:space-between; align-items:center; flex-wrap:wrap; }
.local-replies { color:var(--v2-text); font-size:var(--v2-text-sm); padding-block:var(--v2-space-3); border-bottom:1px solid var(--v2-line); }
.local-replies button { margin:0; padding:var(--v2-space-2) var(--v2-space-3); border-radius:var(--v2-radius-lg); color:var(--v2-brand); background:var(--v2-soft); border:1px solid var(--v2-line); min-height:2.8rem; font:inherit; }
.local-replies button::after { border:none; }
</style>
