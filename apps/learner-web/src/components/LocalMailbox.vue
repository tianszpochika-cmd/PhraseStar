<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { LocalMailboxStatus } from '@englishflow/contracts'
import { mailboxText } from '../../../../packages/i18n/src/local-mailbox'
import { mailbox, mailboxRoute, mailboxView } from '../../../../packages/domain/src/local-practice/mailbox'
import { useSessionStore } from '../stores/session'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
const ui=useLearningUi()
const t=computed(()=>mailboxText(ui.locale.value))
type Result={data:LocalMailboxStatus}
const session=useSessionStore()
const owner=session.authGeneration
const view=reactive(mailboxView())
const code=ref('')
const active=()=>session.authGeneration===owner && !session.deletionPending
const panel=mailbox(view,(body,key)=>body && key
  ? apiClient.post<Result>(mailboxRoute,body,{headers:{'Idempotency-Key':key}})
  : apiClient.get<Result>(mailboxRoute),active)
const canConfirm=computed(()=>['SENT','REJECTED','INVALID','RATE_LIMITED'].includes(view.state))
const canSend=computed(()=>canConfirm.value || view.state==='NOT_STARTED' || view.state==='EXPIRED')
function verify() { void panel.verify(code.value);code.value='' }
function reset() { code.value='';void panel.read() }
onMounted(reset)
onBeforeUnmount(()=>{code.value='';panel.close()})
</script>

<template>
  <section class="mailbox" data-local-mailbox :aria-busy="view.busy">
    <h4 class="title">{{ t.title }}</h4>
    <p>{{ t.hint }}</p>
    <p role="status" :data-mail-state="view.state">{{ t[view.state] }}</p>
    <div v-if="canConfirm" class="actions">
      <input v-model="code" data-mail-code type="text" maxlength="8" inputmode="numeric" autocomplete="off" :placeholder="t.code" :aria-label="t.code" :disabled="view.busy" />
      <button type="button" data-mail-verify :disabled="view.busy || !code" @click="verify">{{ t.confirm }}</button>
    </div>
    <div class="actions">
      <button type="button" v-if="canSend" data-mail-send :disabled="view.busy" @click="panel.send()">{{ t.send }}</button>
      <button type="button" v-if="view.retry" :disabled="view.busy" @click="panel.retry()">{{ t.retry }}</button>
      <button type="button" data-mail-refresh :disabled="view.busy" @click="reset">{{ t.refresh }}</button>
    </div>
  </section>
</template>

<style scoped>
.mailbox{display:grid;gap:var(--v2-space-3);color:var(--v2-ink);background:var(--v2-surface);border:1px solid var(--v2-line);border-radius:var(--v2-radius-md);padding:var(--v2-space-4);overflow-wrap:anywhere}
.title{font-weight:700;margin:0}
.actions{display:flex;align-items:center;flex-wrap:wrap;gap:var(--v2-space-2)}
.actions button,.actions input{min-width:0;min-height:var(--v2-space-12);font:inherit;padding-inline:var(--v2-space-3);border:1px solid var(--v2-line);border-radius:var(--v2-radius-md);background:var(--v2-card);color:var(--v2-ink);margin:0}
.actions input{flex:1 1 var(--v2-space-12)}
.actions button:disabled{opacity:.6}
</style>
