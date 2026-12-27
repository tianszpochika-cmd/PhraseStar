<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { localAiCopy } from '@englishflow/i18n/local-ai'
import { localAiClient, LabError, type Audit, type Turn, type LabRecord } from '../../../../packages/domain/src/local-ai/client'
import { getInMemoryAuthSnapshot } from '../auth/access-token'
import { authLocale } from '../auth/i18n'
import { prepareCandidate, type Candidate } from './LocalAiDraft'
import { appendCandidate, checkSavedDraft } from './LocalAiDraftOwner'

const t = computed(() => localAiCopy(authLocale.value))
const api = localAiClient(getInMemoryAuthSnapshot)
const topic = ref(''), busy = ref(false), loading = ref(false), confirm = ref(false)
const level = ref<NonNullable<Turn['level']>>('A2')
const audit = shallowRef<Audit>([]), reply = shallowRef<LabRecord>()
const draft = computed(() => reply.value?.result && 'reading' in reply.value.result ? reply.value.result : null)
const progress = ref({ fragments: 0, preview: '' })
const alert = ref(''), notice = ref('')
const stateLabel = (value: string) => t.value.state[value as keyof typeof t.value.state] ?? t.value.waiting
const cancelled = ref(false)
const checking = ref(false), savedCode = ref('')
const candidate = shallowRef<Candidate>()
const lookup = ref('')
const receipt = shallowRef<Awaited<ReturnType<typeof checkSavedDraft>>>()
async function reopen(id: string) {
  if (checking.value || busy.value || loading.value) return
  checking.value = true
  reply.value = undefined
  alert.value = notice.value = ''
  discardCandidate()
  try { reply.value = await api.editorDraft(id) }
  catch (e) { alert.value = error(e) }
  finally { checking.value = false }
}
async function verifyDraft() {
  if (checking.value || busy.value || loading.value) return
  checking.value = true
  receipt.value = undefined
  alert.value = notice.value = ''
  try {
    await api.audit()
    receipt.value = await checkSavedDraft(lookup.value.trim())
  } catch (e) {
    const status = e && typeof e === 'object' && 'status' in e ? e.status : undefined
    alert.value = typeof status === 'number' ? error(new LabError(status)) : t.value.intake.unknown
  } finally { checking.value = false }
}
function discardCandidate() {
  candidate.value = undefined
  savedCode.value = ''
}
async function storeDraft(approve = false) {
  const source = reply.value
  if (!source || checking.value || busy.value || savedCode.value || (approve && !candidate.value)) return
  checking.value = true
  notice.value = alert.value = ''
  try {
    const record = await api.editorDraft(source.request_id)
    const checked = await prepareCandidate(record)
    if (source !== reply.value || checked.digest !== (await prepareCandidate(source)).digest) throw new LabError(409)
    if (!approve) candidate.value = checked
    else {
      if (candidate.value?.digest !== checked.digest) throw new LabError(409)
      savedCode.value = await appendCandidate(checked)
      lookup.value = savedCode.value
      receipt.value = undefined
      candidate.value = undefined
    }
  } catch (e) {
    if (!approve) discardCandidate()
    alert.value = e instanceof LabError ? error(e) : approve ? t.value.intake.failed : t.value.intake.invalid
  } finally { checking.value = false }
}
function error(e: unknown) {
  const code = e instanceof LabError ? e.status : 503
  return t.value.errors[code as keyof typeof t.value.errors] ?? t.value.failure
}
async function refresh() {
  loading.value = true
  try { audit.value = await api.audit() }
  catch (e) { alert.value = error(e) }
  finally { loading.value = false }
}
async function generate() {
  if (busy.value || loading.value || checking.value || !topic.value.trim()) return
  discardCandidate()
  let inspect = true
  reply.value = undefined
  confirm.value = cancelled.value = false
  notice.value = alert.value = ''
  busy.value = true
  progress.value = { fragments: 0, preview: '' }
  try {
    const result = await api.send({ task: 'content', level: level.value, text: topic.value.trim() }, event => { progress.value = event })
    if (cancelled.value) return
    reply.value = result
    if (result.state !== 'DELIVERED') alert.value = result.reason?.endsWith('_blocked') ? t.value.blocked : t.value.fallback
  } catch (e) {
    if (!cancelled.value) alert.value = error(e)
    if (e instanceof LabError && [401, 403, 429].includes(e.status)) {
      inspect = false
      audit.value = []
    }
  } finally { busy.value = false; if (inspect) await refresh() }
}
function stop() {
  cancelled.value = true
  api.cancel()
  notice.value = t.value.stopped
}
async function clear() {
  if (checking.value) return
  try {
    await api.clear()
    discardCandidate()
    audit.value = []
    reply.value = undefined
    topic.value = alert.value = ''
    confirm.value = false
    notice.value = t.value.cleared
  } catch (e) { alert.value = error(e) }
}
async function copy() {
  if (!draft.value) return
  try {
    await navigator.clipboard.writeText(JSON.stringify(draft.value, null, 2))
    notice.value = t.value.copied
  } catch { alert.value = t.value.failure }
}
function loadWhenVisible() {
  if (document.hidden) return
  document.removeEventListener('visibilitychange', loadWhenVisible)
  void refresh()
}
onMounted(() => {
  document.addEventListener('visibilitychange', loadWhenVisible)
  loadWhenVisible()
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', loadWhenVisible)
  api.dispose()
})
</script>

<template>
  <section class="experiment" data-local-ai="admin">
    <header><h1>{{ t.editor }}</h1><p>{{ t.draftNotice }}</p><p>{{ t.local }}</p></header>
    <div class="panes">
      <div class="stack">
        <form class="sheet" @submit.prevent="generate">
          <div class="row">
            <label>{{ t.level }}
              <select v-model="level" :disabled="busy"><option v-for="value in ['A1','A2','B1']" :key="value">{{ value }}</option></select>
            </label>
            <el-button text type="primary" :disabled="busy" data-ai-example @click="topic = t.hints.content">{{ t.example }}</el-button>
          </div>
          <el-input v-model="topic" type="textarea" :rows="4" :placeholder="t.placeholders.content"
            :aria-label="t.tasks.content" :disabled="busy" :maxlength="320" show-word-limit data-ai-input />
          <div class="row">
            <el-button v-if="busy" data-ai-cancel @click="stop">{{ t.cancel }}</el-button>
            <el-button v-else type="primary" native-type="submit" :disabled="!topic.trim() || checking || loading" data-ai-submit>
              {{ alert && topic ? t.retry : t.tasks.content }}
            </el-button>
          </div>
        </form>
        <p v-if="alert" class="error" role="alert">{{ alert }}</p>
        <p v-if="notice" role="status">{{ notice }}</p>
        <div v-if="busy && !cancelled" class="sheet" role="status" data-ai-stream>
          <strong>{{ progress.fragments ? t.streaming + ' · ' + progress.fragments + ' ' + t.fragments : t.waiting }}</strong>
          <p>{{ progress.preview }}</p>
        </div>
        <article v-if="draft" class="sheet" data-ai-answer>
          <div class="row">
            <h2>{{ draft.reading.title }}</h2><el-tag type="warning">{{ t.draft }} · {{ draft.level }}</el-tag>
          </div>
          <p>{{ t.source }} · {{ draft.source === 'MOCK' ? t.sample : t.model }} · {{ draft.prompt_version }}</p>
          <div v-for="word in draft.words" :key="word.headword" class="example">
            <strong>{{ word.headword }} · {{ word.meaningCn }}</strong>
            <p>{{ word.example.en }}</p><small>{{ word.example.cn }}</small>
          </div>
          <div v-for="(block, i) in draft.reading.blocks" :key="i">
            <p>{{ i + 1 }} · {{ block.text }}</p><small>{{ block.translation }}</small>
          </div>
          <div v-for="question in draft.questions" :key="question.stem" class="example">
            <strong>{{ question.stem }}</strong>
            <ol type="A"><li v-for="option in question.options" :key="option">{{ option }}</li></ol>
            <p>{{ t.explanation }} · {{ question.evidenceBlockId }} · {{ question.options[question.answerIndex] }}</p>
            <p>{{ question.explanation }}</p>
          </div>
          <div class="row">
            <el-button @click="copy">{{ t.copy }}</el-button>
            <el-button v-if="draft.source === 'LOCAL_QWEN' && !candidate && !savedCode" :loading="checking"
              data-ai-preflight @click="storeDraft()">{{ t.intake.inspect }}</el-button>
          </div>
          <div v-if="candidate" class="example" data-ai-prepared>
            <strong>{{ t.intake.ready }}</strong>
            <p>{{ t.intake.scope }}</p><p>{{ t.intake.rights }}</p>
            <small>{{ candidate.command.contentCode }} · {{ candidate.command.sourceCode }} · {{ candidate.command.licenseCode }}</small>
            <div class="row">
              <el-button :disabled="checking" @click="discardCandidate">{{ t.intake.cancel }}</el-button>
              <el-button type="primary" :loading="checking" data-ai-store @click="storeDraft(true)">{{ t.intake.create }}</el-button>
            </div>
          </div>
          <p v-if="savedCode" role="status" data-ai-stored>{{ t.intake.saved }} · {{ savedCode }}</p>
          <small v-if="savedCode">{{ t.intake.clear }}</small>
        </article>
      </div>
      <aside class="sheet">
        <div class="row"><h2>{{ t.audit }}</h2><el-button text type="primary" :disabled="busy || loading" @click="alert = ''; refresh()">{{ t.refresh }}</el-button></div>
        <p v-if="loading" role="status">{{ t.waiting }}</p>
        <p v-else-if="!audit.length && !alert">{{ t.noAudit }}</p>
        <div v-for="item in audit.slice(-10).reverse()" :key="item.request_id" class="entry">
          <strong>{{ stateLabel(item.history[item.history.length - 1]) }} · {{ item.provider === 'fixture-v1' ? t.sample : t.model }}</strong>
          <small>{{ item.prompt_version }} · {{ t.attempts }} {{ item.attempts }} · {{ item.latency_ms }} {{ t.ms }}</small>
          <el-button v-if="item.task === 'content' && item.history[item.history.length - 1] === 'DELIVERED'"
            :disabled="checking || busy || loading" data-ai-reopen @click="reopen(item.request_id)">{{ t.intake.reopen }}</el-button>
        </div>
        <label>{{ t.intake.code }}
          <el-input v-model="lookup" data-ai-lookup :disabled="checking || busy" :maxlength="47"
            @input="receipt = undefined" />
        </label>
        <el-button :disabled="checking || busy || loading || !lookup" data-ai-check-owner @click="verifyDraft">
          {{ t.intake.lookup }}
        </el-button>
        <div v-if="receipt" data-ai-owner-summary>
          <strong>{{ receipt.title }}</strong>
          <p>{{ t.intake.saved }} · {{ t.version }} {{ receipt.version }} · {{ receipt.license }}</p>
          <small>{{ t.intake.private }}</small>
        </div>
        <div v-if="confirm" class="row">
          <p>{{ t.confirm }}</p><el-button @click="confirm = false">{{ t.close }}</el-button>
          <el-button type="danger" :disabled="busy" @click="clear">{{ t.clear }}</el-button>
        </div>
        <div v-else><el-button :disabled="busy || !audit.length" @click="confirm = true">{{ t.clear }}</el-button></div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.experiment,.stack,.sheet,.entry { display:grid; gap:var(--v2-space-4); min-width:0; line-height:1.6; overflow-wrap:anywhere; color:var(--v2-ink) }
.experiment :is(h1,h2,p,ol) { margin:0 }
.experiment h1 { font-size:var(--v2-text-xl) }
.experiment h2 { font-size:var(--v2-text-lg) }
.experiment small,.experiment header p { font-size:var(--v2-text-sm); color:var(--v2-mut) }
.panes { display:grid; gap:var(--v2-space-5); grid-template-columns:minmax(0,1fr) minmax(16rem,30%); align-items:start }
.sheet { padding:var(--v2-space-5); background:var(--v2-card); border-radius:var(--v2-radius-lg); border:1px solid var(--v2-line); box-shadow:var(--v2-shadow) }
.row,.experiment label { display:flex; align-items:center; flex-wrap:wrap; gap:var(--v2-space-3) }
.row :deep(.el-button) { margin:0 }
.experiment select { padding:var(--v2-space-2) var(--v2-space-3); border:1px solid var(--v2-line); border-radius:var(--v2-radius-sm); font:inherit; color:inherit; background:var(--v2-card) }
.example { padding:var(--v2-space-4); background:var(--v2-soft); border-radius:var(--v2-radius-md) }
.entry { gap:var(--v2-space-1); border-top:1px solid var(--v2-line); padding-top:var(--v2-space-3) }
.error { color:var(--v2-bad) }
@media (max-width: 54rem) { .panes { grid-template-columns:minmax(0,1fr) } }
</style>
