<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { editorialReviewCopy } from '@englishflow/i18n/editorial-review'
import { authLocale } from '../auth/i18n'
import { maxReviewBytes, parseReview, reviewCopy, reviewDecision } from '../domain/local-curriculum'
import { downloadFile } from '../domain/local-course-export'
import { confirmDiscard, useUnsavedChanges } from '../platform/unsaved'
import LocalCourseOutline from './LocalCourseOutline.vue'

const copy = computed(() => editorialReviewCopy(authLocale.value))
const trackName = (key: string) => Object.hasOwn(copy.value.track, key)
  ? copy.value.track[key as keyof typeof copy.value.track] : key
const visible = ref(false)
const input = ref<HTMLInputElement>()
const state = ref<'empty' | 'loading' | 'invalid' | 'ready'>('empty')
const book = shallowRef<ReturnType<typeof parseReview>>()
const source = ref('')
const previous = ref('')
const saved = ref('')
const download = ref<'failed' | 'exported'>()
const dirty = computed(() => source.value !== saved.value)
useUnsavedChanges(dirty)
const sections = ['vocabulary', 'grammar', 'reading', 'placement'] as const
const section = ref<typeof sections[number]>('vocabulary')
const courseIndex = ref(0), chapterIndex = ref(0), unitIndex = ref(0)
const paperIndex = ref(0), wordIndex = ref(0), questionIndex = ref(0)
const answers = ref(new Map<string, string>())
const track = computed(() => book.value?.tracks[courseIndex.value])
const chapter = computed(() => track.value?.chapters[chapterIndex.value])
const unit = computed(() => chapter.value?.units[unitIndex.value])
const word = computed(() => unit.value?.words[wordIndex.value])
const paper = computed(() => book.value?.placement[paperIndex.value])
const group = computed(() => {
  switch (section.value) {
    case 'vocabulary': return word.value?.questions ?? []
    case 'grammar': return unit.value?.grammar.questions ?? []
    case 'reading': return unit.value?.reading ?? []
    case 'placement': return paper.value?.questions ?? []
    default: return []
  }
})
const current = computed(() => group.value[questionIndex.value])
const decision = computed(() => current.value && reviewDecision(current.value, group.value, answers.value, section.value === 'placement'))
const correctLabel = computed(() => current.value?.options.find(o => o.id === current.value?.answer)?.label)
const explanation = computed(() => authLocale.value.startsWith('en') && current.value?.explanationEn
  ? current.value.explanationEn : current.value?.explanation)
let generation = 0

function selectLesson() { wordIndex.value = questionIndex.value = 0 }
function selectChapter() { unitIndex.value = 0; selectLesson() }
function selectTrack() { chapterIndex.value = 0; selectChapter() }
function discard() {
  generation++
  book.value = undefined
  source.value = previous.value = saved.value = ''
  download.value = undefined
  answers.value.clear()
  state.value = 'empty'
  section.value = 'vocabulary'
  courseIndex.value = paperIndex.value = 0
  selectTrack()
  if (input.value) input.value.value = ''
}
async function close(done: () => void) {
  if (await confirmDiscard(dirty.value)) done()
}
function applyCopy(edited: ReturnType<typeof reviewCopy>, index: number) {
  if (edited.serialized !== source.value) previous.value = source.value
  source.value = edited.serialized
  book.value = edited.book
  unitIndex.value = index
  download.value = undefined
  state.value = 'ready'
}
function undo() {
  if (!previous.value) return
  const selected = unit.value?.id
  source.value = previous.value
  book.value = parseReview(previous.value)
  previous.value = ''
  unitIndex.value = Math.max(0,chapter.value?.units.findIndex(item => item.id === selected) ?? 0)
  download.value = undefined
  state.value = 'ready'
}
function downloadCopy() {
  try {
    downloadFile(new TextEncoder().encode(source.value),'application/json;charset=utf-8','curriculum-copy.json')
    saved.value = source.value
    download.value = 'exported'
  } catch { download.value = 'failed' }
}
async function readFile() {
  const file = input.value?.files?.[0]
  if (!file) return
  if (input.value) input.value.value = ''
  const run = ++generation
  if (file.size > maxReviewBytes || !/\.json$/i.test(file.name)) { state.value = 'invalid'; return }
  state.value = 'loading'
  try {
    const raw = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer())
    if (!visible.value || run !== generation) return
    const candidate = reviewCopy(raw)
    if (!(await confirmDiscard(dirty.value))) { state.value = 'ready'; return }
    if (!visible.value || run !== generation) return
    discard()
    source.value = saved.value = candidate.serialized
    book.value = candidate.book
    courseIndex.value = candidate.book.tracks.findIndex(item => item.count > 0)
    state.value = 'ready'
  } catch {
    if (run === generation) state.value = 'invalid'
  }
}
function variant(id: string) {
  const index = group.value.findIndex(q => q.id === id)
  if (index >= 0) questionIndex.value = index
}
function pick(id: string) {
  const question = current.value
  if (question && !question.unmeasured && question.options.some(o => o.id === id)) answers.value.set(question.id, id)
}
function openReview() {
  const first = group.value.findIndex(q => !q.unmeasured)
  if (first >= 0) questionIndex.value = first
}
onBeforeUnmount(discard)
</script>

<template>
  <el-button data-open-review @click="visible = true">{{ copy.open }}</el-button>
  <el-dialog v-model="visible" append-to-body destroy-on-close width="min(1060px, 96vw)" top="4vh"
    :title="copy.title" :close-on-click-modal="false" :before-close="close" @close="discard">
    <section class="preview" data-review-preview>
      <p class="notice">{{ copy.guard }}</p>
      <div class="row">
        <input ref="input" hidden type="file" accept=".json,application/json" @change="readFile" />
        <el-button type="primary" plain data-pick-review :loading="state === 'loading'" @click="input?.click()">{{ copy.choose }}</el-button>
        <el-button v-if="state !== 'empty'" data-clear-review @click="close(discard)">{{ copy.clear }}</el-button>
        <el-button v-if="previous" data-undo-course @click="undo">{{ copy.outline.undo }}</el-button>
        <el-button v-if="book" data-download-course @click="downloadCopy">{{ copy.outline.download }}</el-button>
        <small v-if="book">{{ copy.source }} · {{ book.source }} / {{ book.revision }} · {{ book.count }} {{ copy.lessons }} · {{ book.questions }} {{ copy.questions }}</small>
      </div>
      <small v-if="download || dirty" role="status">{{ download ? copy.outline[download] : copy.outline.changed }}</small>
      <p v-if="state === 'invalid'" role="alert">{{ copy.error }}</p>
      <p v-else-if="state === 'loading'" role="status">{{ copy.readingFile }}</p>
      <div v-else-if="!book" class="empty"><strong>{{ copy.empty }}</strong><p>{{ copy.pick }}</p></div>
      <template v-if="book && state !== 'loading'">
        <nav class="row" :aria-label="copy.title">
          <button v-for="key in sections" :key="key" :data-review-section="key" :aria-pressed="section === key"
            @click="section = key; questionIndex = 0">{{ copy[key] }}</button>
        </nav>
        <div v-if="section === 'placement'" class="row">
          <label>{{ copy.paper }}
            <select v-model="paperIndex" data-review-paper @change="questionIndex = 0">
              <option v-for="(item,i) in book.placement" :key="item.id" :value="i">{{ item.level }} · {{ item.id }}</option>
            </select>
          </label>
          <p v-if="decision">{{ copy.progress }} {{ decision.answered }}/{{ decision.total }} · {{ copy.after }}</p>
          <el-button v-if="decision && decision.answered === decision.total" @click="openReview">{{ copy.review }}</el-button>
        </div>
        <div v-else class="selectors">
          <label>{{ copy.goal }}
            <select v-model="courseIndex" data-review-track @change="selectTrack">
              <option v-for="(item,i) in book.tracks" :key="item.goal" :value="i">{{ trackName(item.goal) }} · {{ item.count }}</option>
            </select>
          </label>
          <template v-if="track?.chapters.length">
            <label>{{ copy.chapter }}
              <select v-model="chapterIndex" data-review-chapter @change="selectChapter">
                <option v-for="(item,i) in track.chapters" :key="item.id" :value="i">{{ item.level }} · {{ item.units.length }} {{ copy.lessons }}</option>
              </select>
            </label>
            <label v-if="chapter">{{ copy.lesson }}
              <select v-model="unitIndex" data-review-unit @change="selectLesson">
                <option v-for="(item,i) in chapter.units" :key="item.id" :value="i">{{ i+1 }} · {{ item.title }}</option>
              </select>
            </label>
          </template>
          <p v-else role="status">{{ copy.pending }}</p>
        </div>
        <LocalCourseOutline v-if="section !== 'placement' && track && chapter && unit"
          :source="source" :track="track" :chapter="chapter" :index="unitIndex" @edited="applyCopy" />
        <div v-if="current && decision" class="panes" :class="{ single: section === 'placement' }">
          <article v-if="unit && section !== 'placement'">
            <h3>{{ unit.title }}</h3><p>{{ unit.goal }}</p>
            <template v-if="section === 'vocabulary' && word">
              <label>{{ copy.word }}
                <select v-model="wordIndex" data-review-word @change="questionIndex = 0">
                  <option v-for="(entry,i) in unit.words" :key="i" :value="i">{{ entry.headword }}</option>
                </select>
              </label>
              <strong>{{ word.headword }} · {{ word.meaning }}</strong><p>{{ word.phrase }} · {{ word.translation }}</p>
            </template>
            <template v-else-if="section === 'grammar'">
              <strong>{{ unit.grammar.topic }}</strong><p>{{ unit.grammar.rule }}</p><small>{{ unit.grammar.error }}</small>
            </template>
            <template v-else>
              <div v-for="block in unit.blocks" :key="block.id" :class="{ evidence: decision.revealed && current.evidence?.id === block.id }">
                <p>{{ block.text }}</p><small>{{ block.translation }}</small>
              </div>
              <strong>{{ copy.production }}</strong><p>{{ unit.production }}</p>
            </template>
          </article>
          <article data-review-question>
            <div class="row">
              <label>{{ copy.prompt }}
                <select v-model="questionIndex" data-review-index>
                  <option v-for="(q,i) in group" :key="q.id" :value="i">{{ i+1 }}/{{ group.length }} {{ answers.has(q.id) ? '✓' : '' }}</option>
                </select>
              </label>
              <el-button :disabled="questionIndex === 0" @click="questionIndex--">{{ copy.previous }}</el-button>
              <el-button :disabled="questionIndex + 1 === group.length" data-review-next @click="questionIndex++">{{ copy.next }}</el-button>
            </div>
            <h3>{{ current.stem }}</h3>
            <template v-if="current.unmeasured">
              <p role="status">{{ copy.unmeasured }}</p>
              <p>{{ current.transcript }}</p>
            </template>
            <template v-else>
              <p>{{ copy.chooseOption }}</p>
              <button v-for="option in current.options" :key="option.id" class="choice" :data-review-answer="option.id"
                :aria-pressed="answers.get(current.id) === option.id" @click="pick(option.id)">
                {{ option.id.toUpperCase() }} · {{ option.label }}
              </button>
              <div v-if="decision.revealed" data-review-feedback role="status" class="evidence">
                <strong>{{ decision.correct ? copy.right : copy.wrong }}</strong>
                <p>{{ copy.answer }} · {{ correctLabel }}</p>
                <p>{{ copy.explanation }} · {{ explanation }}</p>
                <p v-if="current.model">{{ current.model }}</p>
                <p v-if="current.evidence" data-review-evidence>{{ copy.evidence }} · {{ current.evidence.text }}</p>
              </div>
            </template>
            <div class="row">
              <el-button v-if="answers.has(current.id)" @click="answers.delete(current.id)">{{ copy.reset }}</el-button>
              <el-button v-for="id in current.variants" :key="id" data-review-variant @click="variant(id)">
                {{ copy.change }} {{ group.findIndex(q => q.id === id) + 1 }}
              </el-button>
            </div>
          </article>
        </div>
      </template>
    </section>
  </el-dialog>
</template>

<style scoped>
.preview,.preview article,.preview label,.evidence { display:grid; min-width:0; gap:12px; }
.preview { max-height:76vh; overflow:auto; padding:2px; overflow-wrap:anywhere; color:var(--el-text-color-primary); line-height:1.6; }
.preview :is(p,h3) { margin:0; }
.preview :is(small,label) { color:var(--el-text-color-regular); font-size:14px; }
.preview label { gap:4px; }
.preview select,.preview nav button,.choice { min-height:40px; max-width:100%; padding:8px 12px; font:inherit; text-align:left; border-radius:10px; border:1px solid var(--admin-line); background:var(--admin-surface); color:inherit; }
.preview button { cursor:pointer; }
.preview button[aria-pressed=true] { color:var(--admin-brand); background:var(--admin-brand-soft); outline:2px solid currentColor; outline-offset:-2px; }
.row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.row :deep(.el-button) { margin:0; }
.selectors,.panes { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,2fr); gap:14px; }
.panes { grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; }
.panes.single { grid-template-columns:minmax(0,1fr); }
.preview article { padding:16px; border-radius:16px; border:1px solid var(--admin-line); align-content:start; }
.notice,.evidence,.empty { background:var(--admin-brand-soft); padding:12px; border-radius:12px; }
@media (max-width:760px) { .selectors,.panes { grid-template-columns:minmax(0,1fr); } }
</style>
