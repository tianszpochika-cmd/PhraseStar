<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import { useNotice } from '../platform/notice'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { M1017AccountDeletion, M1017PrivacyExport } from '@englishflow/contracts'
import { interpolate } from '@englishflow/i18n'
import { accountPrivacyCopy, accountPrivacyDate, accountPrivacyError } from '@englishflow/i18n/account-privacy'
import { MobileApiError } from '../api/client'
import { cancelAccountDeletion, downloadExport, readCurrentDeletion, readCurrentExport, requestAccountDeletion, startExport } from '../api/account-privacy'
import { LOGIN_PATH } from '../auth/navigation'
import { b10UiLocale } from '../platform/b10-foundation'
import { openUniPage } from '../platform/uni-runtime'
import { useSessionStore } from '../stores/session'

type Action = 'export' | 'delete' | 'cancel'

const session = useSessionStore()
const copy = computed(() => accountPrivacyCopy(b10UiLocale.value))
const when = (text: string, value: string) => interpolate(text, { date: accountPrivacyDate(value, b10UiLocale.value) })

const loading = ref(true)
const unreadable = ref(false)
const exported = ref<M1017PrivacyExport | null>(null)
const deletion = ref<M1017AccountDeletion | null>(null)
const action = ref<Action | null>(null)
const password = ref('')
const understood = ref(false)
const busy = ref(false)
const error = ref('')
const notice = ref('')
useNotice(() => error.value)
useNotice(() => notice.value, 'good')
let timer: ReturnType<typeof setTimeout> | undefined
let left = false

const collecting = computed(() => ['REQUESTED', 'COLLECTING', 'ASSEMBLING'].includes(exported.value?.status ?? ''))
const downloadable = computed(() => exported.value?.download.availability === 'AVAILABLE')

function watchExport(): void {
  clearTimeout(timer)
  if (left || !(collecting.value || exported.value?.status === 'RECOVERY_REQUIRED')) return
  timer = setTimeout(async () => {
    exported.value = await readCurrentExport().catch(() => exported.value)
    watchExport()
  }, collecting.value ? 3000 : 30000)
}

async function load(): Promise<void> {
  loading.value = true
  unreadable.value = false
  try {
    [exported.value, deletion.value] = await Promise.all([readCurrentExport(), readCurrentDeletion()])
    watchExport()
  } catch { unreadable.value = true } finally { loading.value = false }
}

function open(next: Action): void {
  action.value = next
  password.value = ''
  understood.value = false
  error.value = ''
  notice.value = ''
}

function close(): void { action.value = null; password.value = ''; error.value = '' }

async function submit(): Promise<void> {
  if (busy.value || !password.value || (action.value === 'delete' && !understood.value)) return
  busy.value = true
  error.value = ''
  try {
    if (action.value === 'export') {
      exported.value = await startExport(password.value)
      watchExport()
    } else if (action.value === 'cancel' && deletion.value) {
      await cancelAccountDeletion(deletion.value.deletionRequestId, password.value)
      deletion.value = null
      notice.value = copy.value.cancelled
      await session.refreshSilently()
    } else if (action.value === 'delete') {
      const accepted = await requestAccountDeletion(password.value)
      close()
      // Every session is already closed on the server; nothing is left to sign out of.
      session.clear()
      openUniPage(`${LOGIN_PATH}?deletion=${encodeURIComponent(accepted.executeAt)}`)
      return
    }
    close()
  } catch (failure) {
    error.value = accountPrivacyError(failure instanceof MobileApiError ? failure.status : 0, copy.value)
  } finally { busy.value = false; password.value = '' }
}

async function save(): Promise<void> {
  if (busy.value || !exported.value) return
  busy.value = true
  notice.value = ''
  error.value = ''
  try {
    await downloadExport(exported.value.exportId)
    notice.value = copy.value.exportSaved
  } catch {
    error.value = copy.value.downloadFailed
    exported.value = await readCurrentExport().catch(() => exported.value)
  } finally { busy.value = false }
}

onMounted(load)
onBeforeUnmount(() => { left = true; clearTimeout(timer) })
</script>

<template>
  <view class="ap" data-account-privacy>
    <text v-if="loading" class="ap-note" role="status">…</text>
    <view v-else-if="unreadable" class="ap-block">
      <text class="ap-error" role="alert">{{ copy.readFailed }}</text>
      <button tabindex="0" role="button" class="ap-button" type="button" @click="load"><AppIcon name="refresh" :size="18" />{{ copy.retry }}</button>
    </view>
    <template v-else>
      <view v-if="deletion" class="ap-block" data-deletion-pending>
        <text class="ap-heading" role="heading" aria-level="3">{{ when(copy.pendingTitle, deletion.executeAt) }}</text>
        <text class="ap-note">{{ deletion.status === 'PENDING_COOLING_OFF' ? copy.pendingBody : copy.pendingRunning }}</text>
        <button tabindex="0" role="button" v-if="deletion.status === 'PENDING_COOLING_OFF' && action !== 'cancel'" class="ap-button ap-button--main" type="button" @click="open('cancel')"><AppIcon name="refresh" :size="18" />{{ copy.cancelDeletion }}</button>
      </view>

      <view class="ap-block" data-data-export>
        <text class="ap-heading" role="heading" aria-level="3">{{ copy.exportTitle }}</text>
        <text class="ap-note">{{ copy.exportIntro }}</text>
        <text v-if="collecting" class="ap-state" role="status">{{ copy.exportWorking }}</text>
        <text v-else-if="exported?.status === 'RECOVERY_REQUIRED'" class="ap-state" role="status">{{ copy.exportDelayed }}</text>
        <text v-else-if="downloadable && exported" class="ap-state" role="status">{{ when(copy.exportReady, exported.expiresAt) }}</text>
        <text v-else-if="exported?.status === 'EXPIRED'" class="ap-note">{{ copy.exportExpired }}</text>
        <view class="ap-actions">
          <button tabindex="0" role="button" v-if="downloadable" class="ap-button ap-button--main" type="button" :disabled="busy" :aria-disabled="busy" @click="save"><AppIcon name="inbox" :size="18" />{{ copy.exportDownload }}</button>
          <button tabindex="0" role="button" v-if="!collecting && exported?.status !== 'RECOVERY_REQUIRED' && action !== 'export'" class="ap-button" type="button" :disabled="busy" :aria-disabled="busy" @click="open('export')"><AppIcon name="inbox" :size="18" />{{ exported ? copy.exportAgain : copy.exportStart }}</button>
        </view>
      </view>

      <view v-if="!deletion" class="ap-block" data-account-deletion>
        <text class="ap-heading" role="heading" aria-level="3">{{ copy.deleteTitle }}</text>
        <text class="ap-note">{{ copy.deleteIntro }}</text>
        <text class="ap-note">{{ copy.deleteKept }}</text>
        <button tabindex="0" role="button" v-if="action !== 'delete'" class="ap-button ap-button--danger" type="button" :disabled="busy" :aria-disabled="busy" @click="open('delete')"><AppIcon name="x" :size="18" />{{ copy.deleteStart }}</button>
      </view>

      <form v-if="action" class="ap-block" @submit="submit">
        <text v-if="action === 'delete'" class="ap-heading" role="heading" aria-level="3">{{ copy.deleteConfirmTitle }}</text>
        <text class="ap-note">{{ copy.passwordHint }}</text>
        <input v-model="password" class="ap-input" password :focus="true" :maxlength="128" :placeholder="copy.password" :aria-label="copy.password" :disabled="busy" />
        <button tabindex="0" v-if="action === 'delete'" class="ap-check" type="button" role="checkbox" :aria-checked="understood" :disabled="busy" :aria-disabled="busy" @click="understood = !understood">
          <text class="ap-check__box" :class="{ 'is-on': understood }" aria-hidden="true">{{ understood ? '✓' : '' }}</text><text class="ap-check__text">{{ copy.deleteCheck }}</text>
        </button>
        <view class="ap-actions">
          <button tabindex="0" role="button" class="ap-button ap-button--main" form-type="submit" :disabled="busy || !password || (action === 'delete' && !understood)" :aria-disabled="busy || !password || (action === 'delete' && !understood)"><AppIcon name="check" :size="18" />{{ busy ? copy.working : action === 'delete' ? copy.deleteSubmit : action === 'cancel' ? copy.cancelDeletion : copy.confirm }}</button>
          <button tabindex="0" role="button" class="ap-button" type="button" :disabled="busy" :aria-disabled="busy" @click="close">{{ copy.back }}</button>
        </view>
      </form>
    </template>
  </view>
</template>

<style scoped>
.ap, .ap-block { display: grid; gap: 8px; min-width: 0; }
.ap { gap: 16px; }
.ap-block { padding-bottom: 16px; border-bottom: 1px solid var(--v2-line); }
.ap-heading { display: block; color: var(--v2-ink); font-size: 14px; line-height: 1.5; font-weight: 600; }
.ap-note, .ap-state, .ap-error, .ap-ok { display: block; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.ap-note { color: var(--v2-mut); }
.ap-state { color: var(--v2-ink); }
.ap-error { color: var(--v2-bad); }
.ap-ok { color: var(--v2-ok); }
.ap-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.ap-button { display: inline-flex; align-items: center; justify-content: center; justify-self: start; min-height: 44px; margin: 0; padding: 0 14px; border: 1px solid var(--v2-line); border-radius: 12px; color: var(--v2-brand); background: var(--v2-card); font: inherit; font-size: 14px; line-height: 1.5; font-weight: 600; }
.ap-button--main { border-color: var(--v2-brand); color:var(--ios-on-accent); background:var(--ios-accent-fill); }
.ap-button--danger { border-color: var(--v2-bad); color: var(--v2-bad); }
.ap-button[disabled] { opacity: .55; }
.ap-input { min-height: 44px; padding: 0 12px; border: 1px solid var(--v2-line); border-radius: 12px; color: var(--v2-ink); background: var(--v2-card); font-size: 16px; }
.ap-check { display: flex; align-items: center; gap: 10px; min-height: 44px; margin: 0; padding: 0; border: 0; color: var(--v2-ink); background: transparent; font: inherit; font-size: 13px; line-height: 1.5; text-align: left; }
.ap-check__box { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 22px; height: 22px; border: 1px solid var(--v2-line); border-radius: 6px; }
.ap-check__box.is-on { border-color: var(--v2-brand); color:var(--ios-on-accent); background:var(--ios-accent-fill); }
.ap-check__text { flex: 1; }
</style>
