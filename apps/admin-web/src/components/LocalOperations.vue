<script setup lang="ts">
import { computed,onBeforeUnmount,onMounted,ref,shallowRef } from 'vue'
import { ElMessageBox } from 'element-plus'
import type { LocalOperationCase,LocalOperationCases,LocalOperationCommand,LocalOperationReport,LocalRecoveryCommand,LocalRecoveryOutcome,LocalRecoveryTask,LocalRecoveryTasks } from '@englishflow/contracts'
import { localOperationsCopy } from '@englishflow/i18n/local-operations'
import { adminClient,AdminApiError } from '../api/client'
import { authLocale as locale } from '../auth/i18n'
import { useAdminStore } from '../stores/admin'

const ops = '/admin/ops/local-lab'
const recovery = '/admin/recovery/local-lab'
const session = useAdminStore()
const copy = computed(() => localOperationsCopy(locale.value))
const can = (role:string) => session.isAuthenticated && session.can('ops.local.read') && session.can('ops.local.' + role)
const nextAction: Record<Exclude<LocalOperationCase['state'],'CLOSED'>,LocalOperationCommand['action']> =
  {OPEN:'TRIAGE',TRIAGED:'ISOLATE',ACTIONED:'ESCALATE',ESCALATED:'CLOSE'}
type Change = {path:typeof ops,body:LocalOperationCommand} | {path:typeof recovery,body:LocalRecoveryCommand}
const pending = shallowRef<(Change & {key:string})>()
const cases = shallowRef<ReadonlyArray<LocalOperationCase>>()
const tasks = shallowRef<ReadonlyArray<LocalRecoveryTask>>()
type Page<T> = {data:T,meta:{pageSize:number,hasMore:boolean,nextCursor?:string|null}}
const nextCases = ref<string>()
const nextTasks = ref<string>()
function next(meta:Page<unknown>['meta'], previous?:string) {
  if (meta.pageSize !== 20 || typeof meta.hasMore !== 'boolean'
    || (meta.hasMore ? !meta.nextCursor || !/^[A-Za-z0-9._:-]{8,512}$/.test(meta.nextCursor)
      || meta.nextCursor===previous : meta.nextCursor!=null)) throw new Error('Invalid page boundary')
  return meta.nextCursor ?? undefined
}
const error = ref<'denied'|'conflict'|'missing'|'invalid'|'unavailable'|'expired'>()
const notice = ref<'done'|'downloaded'>()
const busy = ref(false)
const locked = computed(() => busy.value || !!error.value || !!pending.value)
const since = (time:string) => new Date(time).toLocaleString(locale.value)
const short = (value:string) => value.slice(-10)
let closed = false
const generation = session.authGeneration
const stale = () => closed || generation !== session.authGeneration || !can('read')

function download(report:LocalOperationReport|undefined) {
  if (!report || report.redacted!==true || report.history.join()!=='FILE,TRIAGE,ISOLATE,ESCALATE,CLOSE'
      || ![report.caseDigest,report.traceDigest,report.reviewDigest].every(value => /^[0-9a-f]{16}$/.test(value))
      || ![report.issuedAt,report.expiresAt].every(value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)
        && Number.isFinite(Date.parse(value)))
      || Date.parse(report.expiresAt) <= Date.now()) throw new Error('Invalid local export')
  const safe = {redacted:true,caseDigest:report.caseDigest,traceDigest:report.traceDigest,reviewDigest:report.reviewDigest,
    issuedAt:report.issuedAt,expiresAt:report.expiresAt,
    history:['FILE','TRIAGE','ISOLATE','ESCALATE','CLOSE']}
  const href = URL.createObjectURL(new Blob([JSON.stringify(safe,null,2)],{type:'application/json'}))
  const link = document.createElement('a')
  link.href = href
  link.download = 'local-review-' + report.caseDigest + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(href),1000)
}

async function refresh(append?:'cases'|'tasks') {
  if (busy.value || stale()) return
  busy.value = true
  error.value = undefined
  notice.value = undefined
  try {
    const command = pending.value
    if (command) {
      const result = await adminClient.request<{data:LocalOperationCase|LocalRecoveryOutcome}>(command.path,{
        method:'POST',body:command.body,headers:{'Idempotency-Key':command.key},handleForbiddenLocally:true})
      if (stale()) return
      if (command.path === ops ? !('caseId' in result.data) : !('task' in result.data)) throw new Error('Invalid receipt')
      if (command.body.action === 'DOWNLOAD') {
        if (!('report' in result.data)) throw new Error('Missing local export')
        download(result.data.report)
        notice.value = 'downloaded'
      } else notice.value = 'done'
      pending.value = undefined
    }
    const cursor=(value?:string)=>value?'?cursor='+encodeURIComponent(value):''
    const [sample,review] = await Promise.all([
      append==='tasks' ? null : adminClient.request<Page<LocalOperationCases>>(ops+cursor(append?nextCases.value:undefined),{handleForbiddenLocally:true}),
      append==='cases' ? null : adminClient.request<Page<LocalRecoveryTasks>>(recovery+cursor(append?nextTasks.value:undefined),{handleForbiddenLocally:true}),
    ])
    if (stale()) return
    const list = sample ? sample.data.cases : []
    const requests = review ? review.data.tasks : []
    if (!Array.isArray(list) || !Array.isArray(requests) || list.length>20 || requests.length>20 ||
      !list.every(item => /^rsk_[0-9a-f]{32}$/.test(item.caseId) && /^[0-9a-f]{32}$/.test(item.traceId)) ||
      !requests.every(item => /^[0-9a-f-]{36}$/.test(item.jobId) && /^rsk_[0-9a-f]{32}$/.test(item.caseId))) {
      throw new Error('Invalid local records')
    }
    if (sample) {
      nextCases.value=next(sample.meta,append?nextCases.value:undefined)
      const rows=append?[...(cases.value??[]),...list]:list
      if (new Set(rows.map(item=>item.caseId)).size!==rows.length) throw new Error('Duplicate case')
      cases.value=rows
    }
    if (review) {
      nextTasks.value=next(review.meta,append?nextTasks.value:undefined)
      const rows=append?[...(tasks.value??[]),...requests]:requests
      if (new Set(rows.map(item=>item.jobId)).size!==rows.length) throw new Error('Duplicate request')
      tasks.value=rows
    }
  } catch (failure) {
    if (stale()) return
    const code = failure instanceof AdminApiError ? failure.status : 0
    cases.value = tasks.value = undefined
    notice.value = undefined
    error.value = code===401 || code===403 ? 'denied' : code===409 ? 'conflict' : code===404 ? 'missing'
      : code===410 ? 'expired' : code===400 || code===422 ? 'invalid' : 'unavailable'
    if (error.value !== 'unavailable') pending.value = undefined
  } finally { busy.value = false }
}

async function send(change:Change) {
  if (locked.value || stale()) return
  if (change.path === recovery && change.body.jobId && change.body.action !== 'DOWNLOAD') {
    try {
      await ElMessageBox.confirm(copy.value.confirmation + ' ' + short(change.body.jobId),copy.value.action[change.body.action],{
        confirmButtonText:copy.value.confirm,cancelButtonText:copy.value.cancel,type:'warning',closeOnClickModal:false})
    } catch { return }
    if (locked.value || stale()) return
  }
  pending.value = {...change,key:crypto.randomUUID()}
  await refresh()
}
onMounted(refresh)
onBeforeUnmount(() => { closed=true; cases.value=tasks.value=pending.value=undefined })
</script>

<template>
  <section v-if="can('read')" class="view-stack local-ops" data-local-operations>
    <el-space wrap>
      <h2>{{ copy.title }}</h2>
      <el-tag type="warning">{{ copy.badge }}</el-tag>
      <el-button :loading="busy" data-ops-refresh @click="refresh()">{{ pending ? copy.retry : copy.reload }}</el-button>
    </el-space>
    <el-alert type="info" :title="copy.description" :closable="false" show-icon />
    <el-alert v-if="error" data-ops-error type="error" :title="copy[error]" :closable="false" show-icon />
    <p v-if="notice" role="status" data-ops-notice>{{ copy[notice] }}</p>
    <el-skeleton v-if="busy && !cases" :rows="4" animated />
    <div v-if="cases && tasks" class="ops-grid">
      <el-card shadow="never">
        <template #header>
          <el-space wrap>
            <strong>{{ copy.cases }}</strong>
            <el-button v-if="can('make')" data-ops-file type="primary" :disabled="locked"
              @click="send({path:ops,body:{action:'FILE'}})">{{ copy.action.FILE }}</el-button>
          </el-space>
        </template>
        <el-empty v-if="!cases.length" :description="copy.emptyCase" />
        <article v-for="item in cases" :key="item.caseId" :data-ops-case="item.caseId">
          <el-space wrap>
            <strong>{{ copy.caseRef }} · {{ short(item.caseId) }}</strong>
            <el-tag>{{ copy.state[item.state] }}</el-tag>
            <el-tag v-if="item.isolated" type="warning">{{ copy.isolated }}</el-tag>
          </el-space>
          <small>{{ copy.trace }} · {{ item.traceId }}</small>
          <small>{{ since(item.openedAt) }}</small>
          <el-space v-if="can('make')" wrap>
            <el-button v-if="item.state!=='CLOSED'" data-ops-advance :disabled="locked"
              @click="send({path:ops,body:{action:nextAction[item.state],caseId:item.caseId}})">{{ copy.action[nextAction[item.state]] }}</el-button>
            <template v-else>
              <el-button data-ops-export :disabled="locked" @click="send({path:recovery,body:{action:'REQUEST_EXPORT',caseId:item.caseId}})">{{ copy.action.REQUEST_EXPORT }}</el-button>
              <el-button data-ops-replay :disabled="locked" @click="send({path:recovery,body:{action:'REQUEST_REPLAY',caseId:item.caseId}})">{{ copy.action.REQUEST_REPLAY }}</el-button>
            </template>
          </el-space>
        </article>
        <el-button v-if="nextCases" data-ops-more-cases :disabled="locked" @click="refresh('cases')">{{ copy.moreCases }}</el-button>
      </el-card>
      <el-card shadow="never">
        <template #header><strong>{{ copy.approvals }}</strong></template>
        <el-empty v-if="!tasks.length" :description="copy.emptyTask" />
        <article v-for="task in tasks" :key="task.jobId" :data-ops-task="task.jobId">
          <el-space wrap>
            <strong>{{ copy.state[task.kind] }} · {{ short(task.jobId) }}</strong>
            <el-tag>{{ copy.state[task.status] }}</el-tag>
            <el-tag v-if="task.kind==='REPLAY'">{{ copy.state[task.effect] }}</el-tag>
          </el-space>
          <small>{{ copy.caseRef }} · {{ short(task.caseId) }} · {{ copy.until }} {{ since(task.expiresAt) }}</small>
          <small v-if="task.kind==='REPLAY' && task.status==='EXECUTED' && task.effect==='NONE'">{{ copy.approvedRun }}</small>
          <el-space wrap>
            <template v-if="task.status==='REQUESTED' && can('review')">
              <el-button data-ops-approve :disabled="locked" type="primary" @click="send({path:recovery,body:{action:'APPROVE',jobId:task.jobId}})">{{ copy.action.APPROVE }}</el-button>
              <el-button data-ops-reject :disabled="locked" @click="send({path:recovery,body:{action:'REJECT',jobId:task.jobId}})">{{ copy.action.REJECT }}</el-button>
            </template>
            <el-button v-if="task.status==='APPROVED' && can('run')" data-ops-execute :disabled="locked"
              @click="send({path:recovery,body:{action:'EXECUTE',jobId:task.jobId}})">{{ copy.action.EXECUTE }}</el-button>
            <el-button v-if="task.kind==='EXPORT' && task.status==='EXECUTED' && can('run')" data-ops-download :disabled="locked"
              @click="send({path:recovery,body:{action:'DOWNLOAD',jobId:task.jobId}})">{{ copy.download }}</el-button>
          </el-space>
        </article>
        <el-button v-if="nextTasks" data-ops-more-tasks :disabled="locked" @click="refresh('tasks')">{{ copy.moreTasks }}</el-button>
      </el-card>
    </div>
  </section>
</template>

<style scoped>
.local-ops,.ops-grid,.ops-grid>* { min-width:0; overflow-wrap:anywhere; }
.ops-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr)); gap:var(--el-component-size-small); }
.ops-grid article { display:grid; gap:var(--el-font-size-small); padding-block:var(--el-font-size-medium); }
.ops-grid article+article { border-top:1px solid var(--el-border-color-light); }
.ops-grid small { color:var(--el-text-color-regular); }
</style>
