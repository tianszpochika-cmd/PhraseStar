<script setup lang="ts">
import { computed, onBeforeUnmount, reactive } from 'vue'
import { localTicketCopy } from '@englishflow/i18n/local-ticket'
import { filesPanel, localFiles } from '../../../../packages/domain/src/local-ticket'
import { adminClient } from '../api/client'
import { authLocale as locale } from '../auth/i18n'
const props = defineProps<{ticketId:string}>()
const copy = computed(() => localTicketCopy(locale.value))
const panel = reactive(filesPanel())
const files = localFiles(panel,props.ticketId,true,path => adminClient.request(path,{handleForbiddenLocally:true}))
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
    <el-button v-if="!panel.visible" data-open-files @click="files.load()">{{ copy.staff }}</el-button>
    <template v-else>
      <div class="local-actions">
        <el-button :disabled="panel.busy" data-refresh-files @click="files.load()">{{ panel.pending ? copy.retry : copy.refresh }}</el-button>
        <el-button data-close-files @click="files.reset()">{{ copy.close }}</el-button>
      </div>
      <p>{{ copy.source }}</p>
      <p v-if="panel.busy" role="status">{{ copy.loading }}</p>
      <p v-if="panel.error" role="alert" data-ticket-file-error>{{ copy.error[panel.error] }}</p>
      <template v-if="panel.data">
        <p v-if="!panel.data.files.length" data-empty-files>{{ copy.empty }}</p>
        <div v-for="file in panel.data.files" :key="file.attachmentId" class="local-object" data-ticket-file>
          <p>{{ copy[file.status] }} · {{ file.sizeBytes }} {{ copy.bytes }}</p>
          <p v-if="file.status === 'READY'" class="local-text" data-ticket-preview>{{ file.text }}</p>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.local-files,.local-object { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; overflow-wrap:anywhere; gap:var(--v2-space-3,1em); }
.local-actions { display:flex; align-items:center; flex-wrap:wrap; gap:var(--v2-space-2,.6em); }
.local-text { white-space:pre-wrap; border:1px solid var(--v2-line,var(--el-border-color)); padding:var(--v2-space-3,1em); border-radius:var(--v2-radius-lg,var(--el-border-radius-base)); }
.local-files { margin-block:var(--el-component-size-small); }
.local-files p { margin:0; }
.local-files :deep(.el-button) { justify-self:start; }
</style>
