<script setup lang="ts">
import { labelField } from '../platform/native-field-label'
import AppIcon from './AppIcon.vue'
import { useNotice } from '../platform/notice'
import { computed, ref } from 'vue'
import { interpolate } from '@englishflow/i18n'
import { SUPPORT_CATEGORIES, SUPPORT_TEXT_LIMIT, supportCategory, supportTextCopy, supportTextError, type SupportCategory } from '@englishflow/i18n/support-text'
import { MobileApiError } from '../api/client'
import { createTextTicket, supportKey } from '../api/support'
import { b10UiLocale as locale } from '../platform/b10-foundation'

const emit = defineEmits<{ created: [ticketId: string] }>()
const copy = computed(() => supportTextCopy(locale.value))
const category = ref<SupportCategory>('TECHNICAL')
const message = ref('')
const busy = ref(false)
const error = ref('')
const notice = ref('')
useNotice(() => error.value)
useNotice(() => notice.value, 'good')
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
    error.value = supportTextError(failure instanceof MobileApiError ? failure.status : 0, copy.value)
  } finally { busy.value = false }
}
</script>

<template>
  <view class="st" data-support-compose>
    <text class="st-label">{{ copy.category }}</text>
    <view class="st-choices" role="group" :aria-label="copy.category">
      <button v-for="code in SUPPORT_CATEGORIES" :key="code" type="button" role="button" tabindex="0" class="st-choice" :class="{ 'is-selected': category === code }" :aria-pressed="category === code" :disabled="busy" @click="category = code"><AppIcon v-if="category === code" name="check" :size="16" />{{ supportCategory(code, locale) }}</button>
    </view>
    <text class="st-label">{{ copy.message }}</text>
    <textarea v-model="message" :ref="field => labelField(field, copy.message)" class="st-input" :maxlength="SUPPORT_TEXT_LIMIT" :disabled="busy" :placeholder="copy.messageHint" :aria-label="copy.message" />
    <text class="st-text">{{ interpolate(copy.count, { count: message.length }) }}</text>
    <button class="st-button" type="button" role="button" tabindex="0" :disabled="busy" :aria-disabled="busy" data-support-submit @click="submit">{{ busy ? copy.submitting : copy.submit }}<AppIcon name="arrow" :size="18" /></button>
  </view>
</template>

<style scoped>
.st { display: grid; gap: 10px; min-width: 0; }
.st-text, .st-error, .st-ok, .st-label { display: block; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.st-text { color: var(--v2-mut); }
.st-error { color: var(--v2-bad); }
.st-ok { color: var(--v2-ok); }
.st-label { color: var(--v2-ink); font-weight: 600; }
.st-choices { display: flex; flex-wrap: wrap; gap: 8px; }
.st .st-choice { display: flex; align-items: center; gap: 4px; min-height: 44px; margin: 0; padding: 0 16px; border: 1px solid transparent; border-radius: 22px; color: var(--v2-ink); background: var(--ios-fill); font: inherit; font-size: 14px; line-height: 1.4; }
.st .st-choice.is-selected { border-color: var(--v2-brand); color: var(--v2-brand); font-weight: 650; }
.st-input { box-sizing: border-box; width: 100%; height: 132px; padding: 12px; border: 0; border-radius: 16px; color: var(--v2-ink); background: var(--ios-fill); font-size: 16px; line-height: 1.5; }
.st-button { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; margin: 0; padding: 0 16px; border: 1px solid var(--v2-brand); border-radius: 14px; color:var(--ios-on-accent); background:var(--ios-accent-fill); font: inherit; font-size: 15px; font-weight: 700; }
.st-button[disabled] { opacity: .55; }
</style>
