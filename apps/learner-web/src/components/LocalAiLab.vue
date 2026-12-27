<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { localAiCopy } from '@englishflow/i18n/local-ai'
import { localAiClient, LabError, type Turn, type LabRecord, type History, type Knowledge, type Courses } from '../../../../packages/domain/src/local-ai/client'
import { getInMemoryAuthSnapshot } from '../auth/access-token'
import { useLearningUi } from '../platform/learning-ui'
import { benchmarkMode, confirmReview, readReviewSource, type ReviewSource } from './LocalAiReviewSource'
import type { BenchmarkReview, LabInput } from '../../../../packages/domain/src/local-ai/client'
import AppIcon from './AppIcon.vue'

const ui = useLearningUi()
const t = computed(() => localAiCopy(ui.locale.value))
const api = localAiClient(getInMemoryAuthSnapshot)
const tasks = ['tutor', 'grammar', 'essay', 'sentence', 'review', 'roleplay'] as const
const task = ref<typeof tasks[number]>('tutor')
const scene = ref<NonNullable<Turn['scene']>>('shopping')
const sample = ref<BenchmarkReview['benchmark']>('positive')
const reviewed = shallowRef<ReviewSource>()
const agreed = ref(false), minutes = ref<NonNullable<Turn['minutes']>>(5)
let reviewGeneration = 0
const level = ref<NonNullable<Turn['level']>>('A2')
const text = ref(''), busy = ref(false), confirming = ref(false), loading = ref(true)
const record = shallowRef<LabRecord>()
const answer = computed(() => record.value?.result)
const history = shallowRef<History>([]), notes = shallowRef<Knowledge>([])
const courses = shallowRef<Courses>([])
const courseCode = ref(''), removeTarget = ref(''), replayed = ref(''), limit = ref(8)
const course = computed(() => courses.value.find(row => row.code === courseCode.value))
const previous = shallowRef<History[number]>()
const citations = computed(() => notes.value.filter(note => record.value?.source_ids.some(id => id === note.id)))
const progress = ref({ fragments: 0, preview: '' })
const alert = ref(''), message = ref('')
const cancelled = ref(false)
const needsReview = ref(false)
let firstLoad = true, focusCheck = false
async function loadNotes(answer: LabRecord) {
  notes.value = []
  const ids = answer.source_ids.filter(id => id.startsWith('synthetic-'))
  if (!ids.length) return
  const allowed = await api.knowledge()
  if (ids.some(id => !allowed.some(item => item.id === id))) throw new LabError(403)
  notes.value = allowed.filter(item => ids.includes(item.id))
}
// Interpret paired emphasis only. Model text is always rendered through Vue interpolation.
function emphasis(value: string) {
  return value.split(/\*\*([^*\n]+)\*\*/g)
}

function error(e: unknown) {
  const status = e instanceof LabError ? e.status : 503
  return t.value.errors[status as keyof typeof t.value.errors] ?? t.value.failure
}
async function refresh() {
  loading.value = true
  history.value = courses.value = []
  reset()
  try {
    const [rows, catalog] = await Promise.all([
      api.history(), api.courses().catch(e => {
        if (e instanceof LabError && [401, 403, 429].includes(e.status)) throw e
        return null
      }),
    ])
    history.value = rows
    courses.value = catalog ?? []
    alert.value = catalog ? '' : t.value.unavailable
  } catch (e) { alert.value = error(e) }
  finally { loading.value = false }
}
function reset(next = task.value, code = '') {
  reviewGeneration++
  reviewed.value = undefined
  agreed.value = false
  task.value = next
  removeTarget.value = replayed.value = ''
  courseCode.value = code
  if (!code && !['A1', 'A2', 'B1'].includes(level.value)) level.value = 'A2'
  text.value = alert.value = message.value = ''
  previous.value = record.value = undefined
  notes.value = []
  confirming.value = false
  progress.value = { fragments: 0, preview: '' }
}
function hideCourse() {
  const denied = courseCode.value
  if (denied) courses.value = courses.value.filter(card => card.code !== denied)
  reset()
  alert.value = t.value.unavailable
}
function requireFreshHistory() {
  if (task.value === 'review' && !benchmarkMode && document.hidden) {
    if (busy.value) cancel()
    reset()
    message.value = t.value.advice.hidden
    needsReview.value = true
    return
  }
  if (!document.hidden && firstLoad) {
    firstLoad = false
    void refresh()
    return
  }
  // One return to the tab can produce both visibilitychange and focus.
  if (focusCheck && !document.hidden) return
  if (!needsReview.value && !record.value && !previous.value && !history.value.length && !focusCheck) return
  needsReview.value = true
  void reviewOnFocus()
}
async function reviewOnFocus() {
  if (!needsReview.value || document.hidden || loading.value || busy.value || focusCheck) return
  focusCheck = true
  needsReview.value = false
  loading.value = true
  const active = record.value
  const prior = previous.value
  const replay = active?.task === 'tutor' || active?.task === 'roleplay'
  const target = (replay && active?.state === 'DELIVERED' ? active.request_id : prior?.request_id)
  const ref = active?.course ?? prior?.course
  history.value = []
  notes.value = []
  record.value = previous.value = undefined
  try {
    const rows = await api.history()
    if (document.hidden || needsReview.value) return
    if (target) {
      const actual = rows.find(row => row.request_id === target)
      if (!actual?.available || (ref && (actual.course?.code !== ref.code || actual.course.version !== ref.version))) {
        hideCourse()
        history.value = rows
        return
      }
      if (replay && active?.state === 'DELIVERED') {
        const current = await api.replay(target)
        if (ref && (current.course?.code !== ref.code || current.course.version !== ref.version)) throw new LabError(403)
        if (document.hidden || needsReview.value) return
        await loadNotes(current)
        if (document.hidden || needsReview.value) return
        record.value = current
      }
      if (prior?.request_id === actual.request_id && actual.turn < 8) previous.value = actual
    } else record.value = active
    history.value = rows
  } catch (e) {
    history.value = []
    notes.value = []
    if (target) hideCourse()
    if (!target || !(e instanceof LabError) || e.status !== 403) alert.value = error(e)
  } finally { focusCheck = false; loading.value = false }
}
watch([loading, busy], () => { void reviewOnFocus() })
async function resume(row: History[number]) {
  if (!row.available || busy.value || loading.value) return
  reset(row.task, row.course?.code)
  loading.value = true
  try {
    const result = await api.replay(row.request_id)
    if (row.course && (course.value?.version !== row.course.version || result.course?.version !== row.course.version
      || result.course.code !== row.course.code)) throw new LabError(409)
    await loadNotes(result)
    record.value = result
    replayed.value = row.text
    level.value = row.level
    if (row.scene) scene.value = row.scene
    previous.value = row.turn < 8 ? row : undefined
  } catch (e) {
    history.value = []
    reset()
    alert.value = row.course && e instanceof LabError && [403, 409].includes(e.status)
      ? t.value.unavailable : error(e)
  } finally { loading.value = false }
}
async function forget(row: History[number]) {
  if (busy.value || loading.value || removeTarget.value !== row.request_id) return
  loading.value = true
  try {
    const removed = new Set(history.value.filter(entry => entry.conversation_id === row.conversation_id)
      .map(entry => entry.request_id))
    await api.forget(row.conversation_id)
    reset()
    history.value = []
    const [rows, audit] = await Promise.all([api.history(), api.audit()])
    if (rows.some(entry => removed.has(entry.request_id)) || audit.some(entry => removed.has(entry.request_id)))
      throw new LabError(502)
    history.value = rows
    message.value = t.value.forgotten
  } catch (e) { alert.value = error(e) }
  finally { loading.value = false }
}
async function previewReview() {
  if (task.value !== 'review' || benchmarkMode || busy.value || loading.value || document.hidden) return
  reset()
  const generation = reviewGeneration
  loading.value = true
  try {
    const current = await readReviewSource(api)
    if (generation === reviewGeneration && !document.hidden) reviewed.value = current
  } catch (e) {
    if (generation === reviewGeneration) alert.value = error(e)
  } finally { loading.value = false }
}
function submitReview() {
  if (busy.value || loading.value || document.hidden) return
  if (benchmarkMode) return run({ task: 'review', benchmark: sample.value })
  if (agreed.value && reviewed.value?.snapshot.length) {
    agreed.value = false
    return run(confirmReview(reviewed.value, minutes.value))
  }
}
function send() {
  if (task.value === 'review') return submitReview()
  if (!text.value.trim() || busy.value || loading.value) return
  const body: Turn = { task: task.value, text: text.value.trim(), level: level.value }
  if (task.value === 'tutor' && courseCode.value) {
    if (!course.value) { alert.value = t.value.unavailable; return }
    body.course = { code: course.value.code, version: course.value.version }
    body.level = course.value.level
  }
  if (task.value === 'roleplay') body.scene = scene.value
  if (previous.value) body.previous_id = previous.value.request_id
  return run(body)
}
async function run(body: LabInput) {
  const generation = reviewGeneration
  busy.value = true
  cancelled.value = confirming.value = false
  record.value = undefined
  removeTarget.value = replayed.value = message.value = alert.value = ''
  progress.value = { fragments: 0, preview: '' }
  try {
    if ('confirmation' in body) {
      const current = await readReviewSource(api)
      if (cancelled.value || document.hidden || generation !== reviewGeneration) return
      if (!current.snapshot.length || JSON.stringify(confirmReview(current, body.minutes)) !== JSON.stringify(body)) {
        throw new LabError(409)
      }
    }
    const result = await api.send(body, event => { progress.value = event })
    if (cancelled.value) return
    await loadNotes(result)
    if (cancelled.value) return
    record.value = result
    if (result.reason === 'course_unavailable') {
      history.value = []
      hideCourse()
    } else if (result.state === 'DEGRADED') {
      alert.value = result.reason?.endsWith('_blocked') ? t.value.blocked : t.value.fallback
    } else if (result.state === 'CANCELLED') message.value = t.value.stopped
    else if (task.value === 'tutor' || task.value === 'roleplay') {
      const rows = await api.history()
      history.value = rows
      const last = history.value.find(item => item.request_id === result.request_id)
      if ('course' in body && body.course && !last?.available) {
        hideCourse()
      } else previous.value = last && last.turn < 8 ? last : undefined
      text.value = ''
    }
  } catch (e) {
    if (!cancelled.value) {
      if (body.task === 'review' || task.value === 'tutor' || task.value === 'roleplay' ||
          (e instanceof LabError && [401, 403, 429].includes(e.status))) {
        reset()
        history.value = []
      }
      alert.value = body.task === 'review' && e instanceof LabError && e.status === 409 ? t.value.advice.stale : error(e)
    }
  }
  finally { busy.value = false }
}
function cancel() {
  cancelled.value = true
  api.cancel()
  message.value = t.value.stopped
}
async function clear() {
  loading.value = true
  try {
    await api.clear()
    reset()
    history.value = []
    message.value = t.value.cleared
  } catch (e) { alert.value = error(e) }
  finally { loading.value = false }
}
async function withdraw() {
  if (!record.value) return
  try {
    await api.withdraw(record.value.request_id)
    reset()
    message.value = t.value.withdrawn
  } catch (e) { alert.value = error(e) }
}
onMounted(() => {
  requireFreshHistory()
  window.addEventListener('focus', requireFreshHistory)
  document.addEventListener('visibilitychange', requireFreshHistory)
})
onBeforeUnmount(() => {
  window.removeEventListener('focus', requireFreshHistory)
  document.removeEventListener('visibilitychange', requireFreshHistory)
  api.dispose()
})
</script>

<template>
  <section class="v2-page ai" data-local-ai="learner">
    <header><h1>{{ t.heading }}</h1><p>{{ t.local }}</p></header>
    <div class="panes">
      <div class="work">
        <form class="panel" @submit.prevent="send">
          <nav :aria-label="t.select" class="line">
            <button v-for="mode in tasks" :key="mode" type="button" :disabled="busy || loading"
              :aria-pressed="task === mode" :data-task="mode" @click="reset(mode)">{{ t.tasks[mode] }}</button>
          </nav>
          <div class="line">
            <label v-if="task === 'tutor' && courses.length">{{ t.course }}
              <select v-model="courseCode" :disabled="busy || loading" data-ai-course @change="reset(task, courseCode)">
                <option value="">{{ t.freeChat }}</option>
                <option v-for="item in courses" :key="item.code" :value="item.code">{{ item.level }} · {{ item.title }}</option>
              </select>
            </label>
            <label v-if="!course && task !== 'review'">{{ t.level }}
              <select v-model="level" :disabled="busy || loading" @change="reset()">
                <option v-for="band in ['A1','A2','B1']" :key="band">{{ band }}</option>
              </select>
            </label>
            <label v-if="task === 'roleplay'">{{ t.scene }}
              <select v-model="scene" :disabled="busy" @change="reset()">
                <option v-for="(label, key) in t.scenes" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <button v-if="previous" type="button" class="link" :disabled="busy" @click="reset()">{{ t.fresh }}</button>
          </div>
          <blockquote v-if="replayed && record && !needsReview" class="hint">{{ t.question }} · {{ replayed }}</blockquote>
          <blockquote v-else-if="previous && !needsReview && previous.request_id !== record?.request_id" class="hint">
            <strong>{{ previous.text }}</strong><p>{{ emphasis(previous.reply).join('') }}</p>
          </blockquote>
          <template v-if="task === 'review'">
            <label v-if="benchmarkMode">{{ t.advice.benchmark }}
              <select v-model="sample" :disabled="loading || busy" data-ai-benchmark @change="reset()">
                <option value="positive">{{ t.advice.positive }}</option>
                <option value="counterexample">{{ t.advice.counterexample }}</option>
                <option value="blocked">{{ t.advice.blocked }}</option>
              </select>
            </label>
            <template v-else>
              <h2>{{ t.advice.source }}</h2>
              <small>{{ t.advice.scope }}</small>
              <div class="line">
                <button :disabled="loading || busy" type="button" data-ai-review-preview @click="previewReview">
                  {{ reviewed ? t.refresh : t.advice.load }}
                </button>
                <label>{{ t.advice.duration }}
                  <select v-model.number="minutes" :disabled="loading || busy" data-ai-minutes @change="agreed = false; record = undefined">
                    <option v-for="m in [5, 15, 30, 45]" :key="m" :value="m">{{ m }} {{ t.minutes }}</option>
                  </select>
                </label>
              </div>
              <template v-if="reviewed?.snapshot.length">
                <div class="hint" data-ai-review-previewed>
                  <div v-for="item in reviewed.snapshot" :key="item.point" class="line">
                    <strong>{{ t.points[item.point] }}</strong>
                    <span>{{ t.advice.open }} {{ item.pending }}</span>
                    <span>{{ t.advice.wrong }} {{ item.misses }}</span>
                    <span>{{ t.advice.due }} {{ item.due_count }}</span>
                  </div>
                </div>
                <small>{{ t.advice.privacy }}</small>
                <label><input type="checkbox" v-model="agreed" :disabled="loading || busy" data-ai-review-consent>{{ t.advice.consent }}</label>
              </template>
              <p v-else-if="reviewed" role="status" data-ai-review-empty>{{ t.advice.empty }}</p>
            </template>
            <button v-if="busy" type="button" class="action" data-ai-cancel @click="cancel">{{ t.cancel }}</button>
            <button v-else type="submit" class="action" data-ai-submit
              :disabled="loading || (!benchmarkMode && (!agreed || !reviewed?.snapshot.length))">
              {{ benchmarkMode ? t.send : t.advice.send }}
            </button>
          </template>
          <template v-else>
          <textarea v-model="text" :aria-label="t.tasks[task]" :placeholder="t.placeholders[task]"
            maxlength="320" rows="4" :disabled="busy || loading" data-ai-input />
          <div class="line">
            <button type="button" class="link" :disabled="busy" data-ai-example @click="text = t.hints[task]">{{ t.example }}</button>
            <small>{{ text.length }} / 320</small>
            <button v-if="busy" class="action" type="button" data-ai-cancel @click="cancel">{{ t.cancel }}</button>
            <button v-else class="action" type="submit" :disabled="!text.trim()" data-ai-submit>
              <AppIcon name="spark" />{{ alert && text ? t.retry : previous ? t.followup : t.send }}
            </button>
          </div>
          </template>
        </form>
        <p v-if="alert" role="alert" class="error">{{ alert }}</p>
        <p v-if="message" role="status">{{ message }}</p>
        <section v-if="busy && !cancelled" class="panel" role="status" data-ai-stream>
          <strong>{{ progress.fragments ? t.streaming + ' · ' + progress.fragments + ' ' + t.fragments : t.waiting }}</strong>
          <p v-if="progress.preview">{{ emphasis(progress.preview).join('') }}</p>
        </section>
        <section v-if="record && answer && !needsReview" class="panel" data-ai-answer>
          <div class="line"><h2>{{ replayed ? t.savedAnswer : t.answer }}</h2><small>{{ record.provider === 'fixture-v1' ? t.sample : t.model }} · {{ record.prompt_version }}</small></div>
          <template v-if="'message' in answer">
            <p><template v-for="(fragment, i) in emphasis(answer.message)" :key="i"><strong v-if="i % 2">{{ fragment }}</strong><template v-else>{{ fragment }}</template></template></p>
            <strong>{{ emphasis(answer.retry).join('') }}</strong>
          </template>
          <template v-else-if="'reply' in answer"><p>{{ answer.reply }}</p><strong>{{ answer.challenge }}</strong></template>
          <template v-else-if="'issues' in answer">
            <strong>{{ answer.corrected }}</strong>
            <p v-if="!answer.issues.length">{{ t.noError }}</p>
            <p v-for="issue in answer.issues" :key="issue.start">{{ issue.quote }} → {{ issue.replacement }} · {{ issue.reason }}</p>
            <p>{{ answer.retry }}</p>
          </template>
          <template v-else-if="'rewrite' in answer">
            <p v-if="answer.scores">{{ t.score }} · {{ t.structure }} {{ answer.scores.structure }} · {{ t.language }} {{ answer.scores.language }}</p>
            <p v-else>{{ t.review }}</p><q v-for="quote in answer.evidence" :key="quote">{{ quote }}</q>
            <p>{{ answer.rewrite }}</p><strong>{{ answer.next_step }}</strong>
          </template>
          <template v-else-if="'parts' in answer">
            <p v-for="(part, i) in answer.parts" :key="i"><strong>{{ t.roles[part.role] }}</strong> · {{ part.quote }}</p>
            <p>{{ answer.translation }}</p><p v-if="answer.ambiguous">{{ t.ambiguous }}</p>
          </template>
          <template v-else-if="'candidates' in answer">
            <p v-if="record.review_evidence" data-ai-review-confirmed>{{ t.advice.sent }} · {{ record.review_evidence.minutes }} {{ t.minutes }}</p>
            <p v-for="item in answer.candidates" :key="item.point">{{ t.points[item.point] }} · {{ item.minutes }} {{ t.minutes }} · {{ item.reason }}</p>
            <button type="button" @click="withdraw">{{ t.withdraw }}</button>
          </template>
          <details v-for="note in citations" :key="note.id"><summary>{{ t.reference }} · {{ note.title }}</summary><p>{{ note.note }}</p></details>
          <details v-if="record.course" data-ai-source>
            <summary>{{ t.reference }} · {{ record.course.title }} · {{ t.version }} {{ record.course.version }}</summary>
            <p>{{ record.course.note }}</p><small>{{ record.course.code }}</small>
          </details>
          <details v-if="record.teaching_reference" data-ai-teaching-reference>
            <summary>{{ t.teachingReference }} · {{ record.teaching_reference.title }} · {{ t.version }} {{ record.teaching_reference.version }}</summary>
            <p>{{ record.teaching_reference.note }}</p><small>{{ record.teaching_reference.id }}</small>
          </details>
        </section>
      </div>
      <aside class="panel">
        <div class="line"><h2>{{ t.recent }}</h2><button class="link" :disabled="loading || busy" @click="refresh">{{ t.refresh }}</button></div>
        <small>{{ t.historyTip }}</small>
        <p v-if="loading" role="status">{{ t.waiting }}</p>
        <p v-else-if="!history.length && !alert">{{ t.empty }}</p>
        <div v-for="row in needsReview ? [] : history.slice(-limit).reverse()" :key="row.request_id" class="history-item">
          <button class="entry" :disabled="busy || loading || !row.available" @click="resume(row)">
            <small>{{ t.tasks[row.task] }} · {{ row.level }} · {{ row.turn }} / 8</small>
            {{ row.available ? row.text : t.unavailable }}
            <small v-if="row.available">{{ t.replay }}</small>
          </button>
          <div v-if="removeTarget === row.request_id" class="line">
            <strong>{{ t.forgetHint }}</strong>
            <button :disabled="loading" @click="removeTarget = ''">{{ t.close }}</button>
            <button :disabled="loading" data-ai-forget-confirm @click="forget(row)">{{ t.forget }}</button>
          </div>
          <button v-else class="link" :disabled="busy || loading" data-ai-forget
            @click="removeTarget = row.request_id; confirming = false">{{ t.forget }}</button>
        </div>
        <button v-if="history.length > limit" class="link" @click="limit += 8">{{ t.older }}</button>
        <div v-if="confirming" class="line">
          <strong>{{ t.confirm }}</strong>
          <button @click="confirming = false">{{ t.close }}</button><button :disabled="busy || loading" @click="clear">{{ t.clear }}</button>
        </div>
        <button v-else class="link" :disabled="busy || loading" @click="confirming = true; removeTarget = ''">{{ t.clear }}</button>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.ai,.work,.panel { display:grid; min-width:0; gap:var(--v2-space-4); color:var(--v2-ink); overflow-wrap:anywhere }
.ai { max-width:72rem; margin-inline:auto; line-height:1.6 }
.ai :is(h1,h2,p,blockquote) { margin:0 }
.ai h1 { font-size:var(--v2-text-xl) }
.ai h2 { font-size:var(--v2-text-lg) }
.ai small,.ai header p { color:var(--v2-mut); font-size:var(--v2-text-sm) }
.panes { display:grid; grid-template-columns:minmax(0, 1fr) minmax(15rem, 30%); gap:var(--v2-space-5); align-items:start }
.panel { background:var(--v2-card); border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); padding:var(--v2-space-5); box-shadow:var(--v2-shadow) }
.line,.ai label,.ai button { display:flex; gap:var(--v2-space-2); flex-wrap:wrap; align-items:center }
.ai :is(button,textarea,select) { border:1px solid var(--v2-line); border-radius:var(--v2-radius-md); padding:var(--v2-space-2) var(--v2-space-3); color:inherit; background:var(--v2-card); font:inherit; min-width:0 }
.ai button,.ai summary { cursor:pointer }
.ai textarea { resize:vertical; width:100%; box-sizing:border-box; padding:var(--v2-space-4) }
.ai button:disabled { cursor:default; opacity:.6 }
.ai button[aria-pressed=true],.ai .hint { color:var(--v2-brand); background:var(--v2-soft); border-color:currentColor }
.ai .hint { border-radius:var(--v2-radius-md); padding:var(--v2-space-4) }
.ai .link { color:var(--v2-brand); border:0; padding-inline:0; justify-self:start }
.ai .entry { display:grid; text-align:left; gap:var(--v2-space-1); overflow-wrap:anywhere }
.ai .history-item { display:grid; min-width:0 }
.ai label,.ai select { max-width:100%; min-width:0 }
.ai .action { margin-left:auto; background:var(--v2-brand); color:var(--v2-inverse); font-weight:600 }
.ai .error { color:var(--v2-bad) }
@media (max-width: 52rem) { .panes { grid-template-columns:minmax(0,1fr) } }
</style>
