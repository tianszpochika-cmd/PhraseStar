<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { M1017AccountDeletion, M1017PrivacyExport } from '@englishflow/contracts'
import { interpolate } from '@englishflow/i18n'
import { accountPrivacyCopy, accountPrivacyDate, accountPrivacyError } from '@englishflow/i18n/account-privacy'
import { ApiError } from '../api/client'
import { cancelAccountDeletion, downloadExport, readCurrentDeletion, readCurrentExport, requestAccountDeletion, startExport } from '../api/account-privacy'
import { useLearningUi } from '../platform/learning-ui'
import { useSessionStore } from '../stores/session'

type Action = 'export' | 'delete' | 'cancel'

const ui = useLearningUi()
const router = useRouter()
const session = useSessionStore()
const copy = computed(() => accountPrivacyCopy(ui.locale.value))
const when = (text: string, value: string) => interpolate(text, { date: accountPrivacyDate(value, ui.locale.value) })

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
const passwordField = ref<HTMLInputElement | null>(null)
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
  requestAnimationFrame(() => passwordField.value?.focus())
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
      await router.replace({ name: 'login', query: { deletion: accepted.executeAt } })
      return
    }
    close()
  } catch (failure) {
    error.value = accountPrivacyError(failure instanceof ApiError ? failure.status : 0, copy.value)
  } finally { busy.value = false; password.value = '' }
}

async function save(): Promise<void> {
  if (busy.value || !exported.value) return
  busy.value = true
  notice.value = ''
  error.value = ''
  try {
    const file = await downloadExport(exported.value.exportId)
    const url = URL.createObjectURL(file.blob)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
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
  <div class="account-privacy" data-account-privacy>
    <p v-if="loading" class="muted" role="status">…</p>
    <div v-else-if="unreadable" class="account-privacy__block">
      <p class="error-text" role="alert">{{ copy.readFailed }}</p>
      <button class="button button--secondary" type="button" @click="load">{{ copy.retry }}</button>
    </div>
    <template v-else>
      <section v-if="deletion" class="account-privacy__block account-privacy__pending" data-deletion-pending>
        <h3>{{ when(copy.pendingTitle, deletion.executeAt) }}</h3>
        <p class="muted">{{ deletion.status === 'PENDING_COOLING_OFF' ? copy.pendingBody : copy.pendingRunning }}</p>
        <button v-if="deletion.status === 'PENDING_COOLING_OFF' && action !== 'cancel'" class="button button--primary" type="button" @click="open('cancel')">{{ copy.cancelDeletion }}</button>
      </section>

      <section class="account-privacy__block" data-data-export>
        <h3>{{ copy.exportTitle }}</h3>
        <p class="muted">{{ copy.exportIntro }}</p>
        <p v-if="collecting" role="status">{{ copy.exportWorking }}</p>
        <p v-else-if="exported?.status === 'RECOVERY_REQUIRED'" role="status">{{ copy.exportDelayed }}</p>
        <p v-else-if="downloadable && exported" role="status">{{ when(copy.exportReady, exported.expiresAt) }}</p>
        <p v-else-if="exported?.status === 'EXPIRED'" class="muted">{{ copy.exportExpired }}</p>
        <div class="account-privacy__actions">
          <button v-if="downloadable" class="button button--primary" type="button" :disabled="busy" @click="save">{{ copy.exportDownload }}</button>
          <button v-if="!collecting && exported?.status !== 'RECOVERY_REQUIRED' && action !== 'export'" class="button button--secondary" type="button" :disabled="busy" @click="open('export')">{{ exported ? copy.exportAgain : copy.exportStart }}</button>
        </div>
      </section>

      <section v-if="!deletion" class="account-privacy__block" data-account-deletion>
        <h3>{{ copy.deleteTitle }}</h3>
        <p class="muted">{{ copy.deleteIntro }}</p>
        <p class="muted">{{ copy.deleteKept }}</p>
        <button v-if="action !== 'delete'" class="button button--secondary account-privacy__danger" type="button" :disabled="busy" @click="open('delete')">{{ copy.deleteStart }}</button>
      </section>

      <form v-if="action" class="account-privacy__block account-privacy__confirm" @submit.prevent="submit">
        <h3 v-if="action === 'delete'">{{ copy.deleteConfirmTitle }}</h3>
        <p class="muted">{{ copy.passwordHint }}</p>
        <label>{{ copy.password }}<input ref="passwordField" v-model="password" type="password" name="current-password" autocomplete="current-password" maxlength="128" :disabled="busy" /></label>
        <label v-if="action === 'delete'" class="account-privacy__check"><input v-model="understood" type="checkbox" :disabled="busy" />{{ copy.deleteCheck }}</label>
        <div class="account-privacy__actions">
          <button class="button button--primary" type="submit" :disabled="busy || !password || (action === 'delete' && !understood)">{{ busy ? copy.working : action === 'delete' ? copy.deleteSubmit : action === 'cancel' ? copy.cancelDeletion : copy.confirm }}</button>
          <button class="button button--ghost" type="button" :disabled="busy" @click="close">{{ copy.back }}</button>
        </div>
      </form>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <p v-if="notice" class="success-text" role="status">{{ notice }}</p>
    </template>
  </div>
</template>

<style scoped>
.account-privacy, .account-privacy__block { display: grid; gap: 12px; }
.account-privacy { gap: 20px; }
.account-privacy__block { justify-items: start; padding-bottom: 20px; border-bottom: 1px solid var(--yx-color-border); }
.account-privacy__block h3, .account-privacy__block p { margin: 0; }
.account-privacy__block label { display: grid; gap: 8px; width: min(100%, 360px); color: var(--yx-color-text-secondary); font-weight: 600; }
.account-privacy__block input:not([type='checkbox']) { min-height: 44px; padding: 10px 12px; border: 1px solid var(--yx-color-border); border-radius: 10px; background: var(--yx-color-surface-card); color: inherit; }
.account-privacy__block .account-privacy__check { display: flex; align-items: center; width: auto; min-height: 44px; }
.account-privacy__actions { display: flex; flex-wrap: wrap; gap: 10px; }
.account-privacy__danger { color: var(--yx-color-danger); border-color: var(--yx-color-danger); }
.muted { color: var(--yx-color-text-secondary); }
.success-text { color: var(--yx-color-success); }
.error-text { color: var(--yx-color-danger); }
</style>
