<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from 'vue'
import { localTicketCopy } from '@englishflow/i18n/local-ticket'
import type { SupportConversation } from '@englishflow/contracts'
import { visibleReply } from '../../../../packages/domain/src/local-ticket-replies'
import { filesPanel, localFiles } from '../../../../packages/domain/src/local-ticket'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
const { locale } = useLearningUi()
const props = defineProps<{ticketId:string;conversation:SupportConversation;updating:boolean}>()
const copy = computed(() => localTicketCopy(locale.value))
const panel = reactive(filesPanel())
const emit = defineEmits<{ replies: [count: number],reload:[] }>()
const readyReply = computed(() => visibleReply(props.ticketId,props.conversation,panel.data))
function acknowledge() {
  const replyId = readyReply.value
  if (replyId && !props.updating) void files.send({action:'ACK',replyId})
}
watch(() => panel.data, data => { if (data) emit('replies',data.unreadReplies) })
const files = localFiles(panel,props.ticketId,false,(path,body,key) =>
  body ? apiClient.post(path,body,{headers:{'Idempotency-Key':key!}}) : apiClient.get(path))
const refresh = window.setInterval(files.check, 15000)
document.addEventListener('visibilitychange',files.check)
onBeforeUnmount(() => {
  files.dispose()
  window.clearInterval(refresh)
  document.removeEventListener('visibilitychange',files.check)
})
</script>

<template>
  <div class="local-files" data-local-ticket>
    <button v-if="!panel.visible" data-open-files @click="files.load()">{{ copy.open }}</button>
    <template v-else>
      <div class="local-actions">
        <button :disabled="panel.busy" data-refresh-files @click="files.load()">{{ panel.pending ? copy.retry : copy.refresh }}</button>
        <button data-close-files @click="files.reset()">{{ copy.close }}</button>
      </div>
      <p>{{ copy.source }}</p>
      <p v-if="panel.busy" role="status">{{ copy.loading }}</p>
      <p v-if="panel.error" role="alert" data-ticket-file-error>{{ copy.error[panel.error] }}</p>
      <template v-if="panel.data">
        <div v-if="panel.data.latestReplyId" class="local-actions" data-unread-replies role="status">
          <p>{{ copy.unread }} · {{ panel.data.unreadReplies }}</p>
          <button v-if="readyReply" :disabled="panel.busy || updating" data-ack-replies @click="acknowledge">{{ copy.ack }}</button>
          <template v-else>
            <p>{{ copy.newer }}</p>
            <button :disabled="panel.busy || updating" data-refresh-thread @click="emit('reload')">{{ copy.reload }}</button>
          </template>
        </div>
        <p v-if="!panel.data.files.length" data-empty-files>{{ copy.empty }}</p>
        <div v-for="file in panel.data.files" :key="file.attachmentId" class="local-object" data-ticket-file>
          <p>{{ copy[file.status] }} · {{ file.sizeBytes }} {{ copy.bytes }}</p>
          <p v-if="file.status === 'READY'" class="local-text" data-ticket-preview>{{ file.text }}</p>
          <button v-if="file.status !== 'REVOKING'" :disabled="panel.busy" data-revoke-file
            @click="files.send({action:'REVOKE',attachmentId:file.attachmentId})">{{ copy.revoke }}</button>
        </div>
        <template v-if="panel.data.canAttach">
          <p>{{ copy.limit }}</p>
          <button :disabled="panel.busy" data-pick-file @click="files.pick()">{{ copy.attach }}</button>
          <template v-if="panel.preview">
            <p class="local-text" data-local-preview>{{ panel.preview }}</p>
            <div class="local-actions">
              <button class="local-primary" :disabled="panel.busy" data-upload-file
                @click="files.send({action:'ADD',text:panel.preview,synthetic:true,mime:'text/plain'})">{{ copy.upload }}</button>
              <button :disabled="panel.busy" @click="panel.preview = ''">{{ copy.cancel }}</button>
            </div>
          </template>
        </template>
      </template>
    </template>
  </div>
</template>

<style scoped>
.local-files,.local-object { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; overflow-wrap:anywhere; gap:var(--v2-space-3,1em); }
.local-actions { display:flex; align-items:center; flex-wrap:wrap; gap:var(--v2-space-2,.6em); }
.local-text { white-space:pre-wrap; border:1px solid var(--v2-line,var(--el-border-color)); padding:var(--v2-space-3,1em); border-radius:var(--v2-radius-lg,var(--el-border-radius-base)); }
.local-files button { justify-self:start; margin:0; border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); color:var(--v2-brand); background:var(--v2-card); min-height:2.8rem; max-inline-size:100%; padding:var(--v2-space-2,.6em) var(--v2-space-3,1em); white-space:normal; font:inherit; line-height:1.4; cursor:pointer; }
.local-files button.local-primary { background:var(--v2-soft); border-color:var(--v2-brand); }
.local-files button[disabled] { opacity:.55; }
.local-files button::after { border:none; }
.local-files p { margin:0; line-height:1.5; font-size:var(--v2-text-sm); }
</style>
