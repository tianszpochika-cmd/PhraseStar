<script setup lang="ts">
import { labelField } from '../platform/native-field-label'
import AppIcon from './AppIcon.vue'
import { useNotice } from '../platform/notice'
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import type { SupportConversation } from '@englishflow/contracts'
import { interpolate } from '@englishflow/i18n'
import { accountPrivacyDate } from '@englishflow/i18n/account-privacy'
import { SUPPORT_TEXT_LIMIT, supportTextCopy, supportTextError } from '@englishflow/i18n/support-text'
import { MobileApiError } from '../api/client'
import { readSupportConversation, sendSupportMessage, supportKey } from '../api/support'
import { b10UiLocale as locale } from '../platform/b10-foundation'

const props = defineProps<{ ticketId: string }>()
// #ifdef H5
const LocalTicketFiles = import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORT_FILES === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
  ? defineAsyncComponent(() => import('./LocalTicketFiles.vue')) : null
// #endif
const emit = defineEmits<{ state: [state: string, createdAt: string], replies: [count: number] }>()
const copy = computed(() => supportTextCopy(locale.value))
const conversation = ref<SupportConversation | null>(null)
const failed = ref(false)
const message = ref('')
const busy = ref(false)
const error = ref('')
const notice = ref('')
useNotice(() => error.value)
useNotice(() => notice.value, 'good')
let key = ''
let sentText = ''
let request = 0

function show(next: SupportConversation): void {
  conversation.value = next
  emit('state', next.state, next.createdAt)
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
    const status = failure instanceof MobileApiError ? failure.status : 0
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
  <view class="st" data-support-conversation>
    <template v-if="failed">
      <text class="st-error" role="alert">{{ copy.readFailed }}</text>
      <button class="st-button" type="button" role="button" tabindex="0" @click="load"><AppIcon name="refresh" :size="18" />{{ copy.retry }}</button>
    </template>
    <text v-else-if="!conversation" class="st-text" role="status">{{ copy.loading }}</text>
    <text v-else-if="!conversation.messages.length" class="st-text">{{ copy.legacy }}</text>
    <template v-else>
      <text class="st-label">{{ copy.conversation }}</text>
      <view v-for="item in conversation.messages" :key="item.messageId" class="st-message" :class="{ 'is-support': item.author === 'SUPPORT_AGENT' }">
        <text class="st-label">{{ item.author === 'SUPPORT_AGENT' ? copy.support : copy.you }}</text>
        <text class="st-body">{{ item.body }}</text>
        <text class="st-text">{{ accountPrivacyDate(item.createdAt, locale) }}</text>
      </view>
      <!-- #ifdef H5 -->
      <LocalTicketFiles v-if="LocalTicketFiles" :key="ticketId" :ticket-id="ticketId"
        :conversation="conversation" :updating="busy" @reload="refreshConversation" @replies="emit('replies',$event)" />
      <!-- #endif -->
      <template v-if="conversation.canReply">
        <text v-if="conversation.state === 'RESOLVED'" class="st-text">{{ copy.resolvedHint }}</text>
        <text class="st-label">{{ copy.reply }}</text>
        <textarea v-model="message" :ref="field => labelField(field, copy.reply)" class="st-input" :maxlength="SUPPORT_TEXT_LIMIT" :disabled="busy" :placeholder="copy.replyHint" :aria-label="copy.reply" />
        <text class="st-text">{{ interpolate(copy.count, { count: message.length }) }}</text>
        <button class="st-button" type="button" role="button" tabindex="0" :disabled="busy || !message.trim()" :aria-disabled="busy || !message.trim()" data-support-send @click="send">{{ busy ? copy.sending : copy.send }}<AppIcon name="arrow" :size="18" /></button>
      </template>
      <text v-else class="st-text">{{ copy.closed }}</text>
    </template>
  </view>
</template>

<style scoped>
.st { display: grid; gap: 10px; min-width: 0; }
.st-text, .st-error, .st-ok, .st-label { display: block; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.st-text { color: var(--v2-mut); }
.st-error { color: var(--v2-bad); }
.st-ok { color: var(--v2-ok); }
.st-label { color: var(--v2-ink); font-weight: 600; }
.st-choice { display: flex; align-items: center; justify-content: space-between; min-height: 44px; padding: 0 12px; border: 0; border-radius: 14px; color: var(--v2-ink); background: var(--ios-fill); font-size: 15px; }
.st-input { box-sizing: border-box; width: 100%; height: 132px; padding: 12px; border: 0; border-radius: 16px; color: var(--v2-ink); background: var(--ios-fill); font-size: 16px; line-height: 1.5; }
.st-button { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; margin: 0; padding: 0 16px; border: 1px solid var(--v2-brand); border-radius: 14px; color:var(--ios-on-accent); background:var(--ios-accent-fill); font: inherit; font-size: 15px; font-weight: 700; }
.st-button[disabled] { opacity: .55; }
.st-message { display: grid; gap: 4px; padding: 12px 14px; border: 1px solid transparent; border-radius: 16px; background: var(--v2-surface); }
.st-message.is-support { background: var(--ios-violet-soft, var(--v2-surface)); }
.st-body { display: block; color: var(--v2-ink); font-size: 15px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
