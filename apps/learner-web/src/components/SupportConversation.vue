<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import type { SupportConversation } from '@englishflow/contracts'
import { interpolate } from '@englishflow/i18n'
import { accountPrivacyDate } from '@englishflow/i18n/account-privacy'
import { SUPPORT_TEXT_LIMIT, supportTextCopy, supportTextError } from '@englishflow/i18n/support-text'
import { ApiError } from '../api/client'
import { readSupportConversation, sendSupportMessage, supportKey } from '../api/support'
import { useLearningUi } from '../platform/learning-ui'

const { locale } = useLearningUi()
const LocalTicketFiles = import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORT_FILES === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
  ? defineAsyncComponent(() => import('./LocalTicketFiles.vue')) : null
const props = defineProps<{ ticketId: string }>()
const emit = defineEmits<{ state: [state: string], replies: [count: number] }>()
const copy = computed(() => supportTextCopy(locale.value))
const conversation = ref<SupportConversation | null>(null)
const failed = ref(false)
const message = ref('')
const busy = ref(false)
const error = ref('')
const notice = ref('')
let key = ''
let sentText = ''
let request = 0

function show(next: SupportConversation): void {
  conversation.value = next
  emit('state', next.state)
}

async function load(): Promise<void> {
  const current = ++request
  failed.value = false
  try {
    const next = await readSupportConversation(props.ticketId)
    if (current === request) show(next)
  } catch { if (current === request) failed.value = true }
}

async function refreshConversation(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try { await load() } finally { busy.value = false }
}

async function send(): Promise<void> {
  const text = message.value.trim()
  if (busy.value || !text) return
  if (text !== sentText) { key = supportKey(); sentText = text }
  const current = request
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const next = await sendSupportMessage(props.ticketId, text, key)
    if (current !== request) return
    show(next)
    message.value = ''
    sentText = ''
    notice.value = copy.value.sent
  } catch (failure) {
    if (current !== request) return
    const status = failure instanceof ApiError ? failure.status : 0
    error.value = supportTextError(status, copy.value)
    if (status === 409) await load()
  } finally { busy.value = false }
}

watch(() => props.ticketId, () => {
  conversation.value = null
  message.value = ''
  error.value = ''
  notice.value = ''
  void load()
}, { immediate: true })
onBeforeUnmount(() => { request += 1 })
</script>

<template>
  <div class="st" data-support-conversation>
    <template v-if="failed">
      <p class="st-error" role="alert">{{ copy.readFailed }}</p>
      <button class="button" type="button" @click="load">{{ copy.retry }}</button>
    </template>
    <p v-else-if="!conversation" role="status">{{ copy.loading }}</p>
    <p v-else-if="!conversation.messages.length">{{ copy.legacy }}</p>
    <template v-else>
      <ol class="st-messages" :aria-label="copy.conversation">
        <li v-for="item in conversation.messages" :key="item.messageId" :class="{ 'is-support': item.author === 'SUPPORT_AGENT' }">
          <strong>{{ item.author === 'SUPPORT_AGENT' ? copy.support : copy.you }} <small>{{ accountPrivacyDate(item.createdAt, locale) }}</small></strong>
          <p class="st-body">{{ item.body }}</p>
        </li>
      </ol>
      <LocalTicketFiles v-if="LocalTicketFiles" :key="ticketId" :ticket-id="ticketId"
        :conversation="conversation" :updating="busy" @reload="refreshConversation" @replies="emit('replies',$event)" />
      <form v-if="conversation.canReply" class="st" @submit.prevent="send">
        <p v-if="conversation.state === 'RESOLVED'">{{ copy.resolvedHint }}</p>
        <label>{{ copy.reply }}
          <textarea v-model="message" :maxlength="SUPPORT_TEXT_LIMIT" :disabled="busy" :placeholder="copy.replyHint" />
        </label>
        <p>{{ interpolate(copy.count, { count: message.length }) }}</p>
        <button class="button" type="submit" :disabled="busy || !message.trim()">{{ busy ? copy.sending : copy.send }}</button>
      </form>
      <p v-else>{{ copy.closed }}</p>
      <p v-if="error" class="st-error" role="alert">{{ error }}</p>
      <p v-if="notice" class="st-ok" role="status">{{ notice }}</p>
    </template>
  </div>
</template>

<style scoped>
.st { display: grid; gap: var(--v2-space-3); min-width: 0; }
.st p { margin: 0; color: var(--v2-mut); font-size: var(--v2-text-sm); line-height: 1.6; overflow-wrap: anywhere; }
.st label { display: grid; gap: var(--v2-space-2); color: var(--v2-ink); font-size: var(--v2-text-sm); font-weight: 600; }
.st select, .st textarea { width: 100%; box-sizing: border-box; padding: var(--v2-space-3); border: 1px solid var(--v2-line); border-radius: var(--v2-radius-md); background: var(--v2-surface); color: var(--v2-ink); font: inherit; font-weight: 400; }
.st textarea { min-height: 120px; resize: vertical; }
.st select:focus-visible, .st textarea:focus-visible { outline: 2px solid var(--v2-brand); outline-offset: 2px; }
.st .st-error { color: var(--v2-bad); }
.st .st-ok { color: var(--v2-ok); }
.st-messages { display: grid; gap: var(--v2-space-3); margin: 0; padding: 0; list-style: none; }
.st-messages li { display: grid; gap: var(--v2-space-1); padding: var(--v2-space-3) var(--v2-space-4); border: 1px solid var(--v2-line); border-radius: var(--v2-radius-md); background: var(--v2-surface); }
.st-messages .is-support { border-color: var(--v2-brand); }
.st-messages strong { color: var(--v2-ink); font-size: var(--v2-text-sm); }
.st-messages small { color: var(--v2-mut); font-size: var(--v2-text-xs); font-weight: 400; }
.st .st-body { color: var(--v2-ink); white-space: pre-wrap; }
</style>
