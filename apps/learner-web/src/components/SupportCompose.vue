<script setup lang="ts">
import { computed, ref } from 'vue'
import { interpolate } from '@englishflow/i18n'
import { SUPPORT_CATEGORIES, SUPPORT_TEXT_LIMIT, supportCategory, supportTextCopy, supportTextError, type SupportCategory } from '@englishflow/i18n/support-text'
import { ApiError } from '../api/client'
import { createTextTicket, supportKey } from '../api/support'
import { useLearningUi } from '../platform/learning-ui'

const { locale } = useLearningUi()
const emit = defineEmits<{ created: [ticketId: string] }>()
const copy = computed(() => supportTextCopy(locale.value))
const category = ref<SupportCategory>('TECHNICAL')
const message = ref('')
const busy = ref(false)
const error = ref('')
const notice = ref('')
let key = ''
let sentText = ''

async function submit(): Promise<void> {
  if (busy.value) return
  const text = message.value.trim()
  notice.value = ''
  error.value = text ? '' : copy.value.required
  if (!text) return
  // A changed question is a new request; an unchanged one is the same request sent again.
  if (`${category.value}\n${text}` !== sentText) { key = supportKey(); sentText = `${category.value}\n${text}` }
  busy.value = true
  try {
    const ticket = await createTextTicket({ categoryCode: category.value, message: text }, key)
    message.value = ''
    sentText = ''
    notice.value = copy.value.submitted
    emit('created', ticket.ticketId)
  } catch (failure) {
    error.value = supportTextError(failure instanceof ApiError ? failure.status : 0, copy.value)
  } finally { busy.value = false }
}
</script>

<template>
  <form class="st" data-support-compose @submit.prevent="submit">
    <p>{{ copy.composeIntro }}</p>
    <label>{{ copy.category }}
      <select v-model="category" :disabled="busy">
        <option v-for="code in SUPPORT_CATEGORIES" :key="code" :value="code">{{ supportCategory(code, locale) }}</option>
      </select>
    </label>
    <label>{{ copy.message }}
      <textarea v-model="message" :maxlength="SUPPORT_TEXT_LIMIT" :disabled="busy" :placeholder="copy.messageHint" />
    </label>
    <p>{{ interpolate(copy.count, { count: message.length }) }}</p>
    <p v-if="error" class="st-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="st-ok" role="status">{{ notice }}</p>
    <button class="button" type="submit" :disabled="busy">{{ busy ? copy.submitting : copy.submit }}</button>
  </form>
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
</style>
