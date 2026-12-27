<script setup lang="ts">
import { computed,onMounted,onBeforeUnmount,shallowReactive,ref,defineAsyncComponent } from 'vue'
import { workbookCopy } from '../../../../packages/i18n/src/local-workbook'
import { localOutlineCopy } from '@englishflow/i18n/local-outline'
import { localWordFields,outlineReader,type OutlineReader } from '../../../../packages/domain/src/local-outline'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
const {locale}=useLearningUi()
const copy=computed(()=>localOutlineCopy(locale.value))
const LocalWorkbook=defineAsyncComponent(()=>import('./LocalWorkbook.vue'))
const books=ref(false)
const viewKey='local-outline.workbooks'
try {books.value=sessionStorage.getItem(viewKey)==='1'}catch{/* default to chapter reading */}
function showBooks(value:boolean) {
  books.value=value
  try {if(value)sessionStorage.setItem(viewKey,'1');else sessionStorage.removeItem(viewKey)}catch{/* memory only */}
  if(!value)void reader.load()
}
const model=shallowReactive<OutlineReader>({busy:false,chapter:0})
const reader=outlineReader(model,path=>apiClient.get(path))
const chapter=computed(()=>model.data?.chapters[model.chapter])
const lesson=computed(()=>model.data?.lesson)
const title=(id:string)=>model.data?.chapters.flatMap(item=>item.lessons).find(row=>row.contentCode===id)?.title
function recheck() {
  if (!books.value && !document.hidden && !model.busy && model.data) void reader.load(lesson.value)
}
const interval=window.setInterval(recheck,60000)
onMounted(()=>{
  document.addEventListener('visibilitychange',recheck)
  if(!books.value)void reader.load()
})
onBeforeUnmount(()=>{
  window.clearInterval(interval)
  document.removeEventListener('visibilitychange',recheck)
  reader.dispose()
})
</script>

<template>
  <LocalWorkbook v-if="books" @close="showBooks(false)" />
  <div v-else class="outline-reader" data-outline-reader>
    <div class="reader-toolbar">
      <button data-outline-books @click="showBooks(true)">{{ workbookCopy(locale).shelf }}</button>
      <p class="reader-tag">{{ copy.lab }} · {{ copy.reader }}</p>
      <button :disabled="model.busy" data-outline-refresh @click="reader.load()">{{ lesson ? copy.back : copy.refresh }}</button>
    </div>
    <p role="status" v-if="model.busy">{{ copy.loading }}</p>
    <p role="alert" v-else-if="model.error" data-outline-error>{{ copy[model.error] }}</p>
    <template v-else-if="model.data && chapter">
      <h2 class="reader-title">{{ model.data.title }} · {{ copy.version }} {{ model.data.version }}</h2>
      <p class="reader-hint">{{ copy.study }}</p>
      <div class="reader-body" v-if="lesson" :data-outline-lesson="lesson.contentCode">
        <h2 class="reader-title">{{ lesson.title }}</h2>
        <p>{{ lesson.goal }} · {{ copy.binding }} {{ lesson.sourceVersion }}</p>
        <div class="reader-card">
          <p v-for="(paragraph,i) in lesson.paragraphs" :key="i" data-outline-paragraph>{{ paragraph }}</p>
        </div>
        <p>{{ copy.grammar }} · {{ lesson.grammar }}</p>
        <p class="reader-title">{{ copy.words }}</p>
        <div class="reader-grid">
          <div v-for="word in lesson.words" :key="word.headword" class="reader-card" data-outline-word>
            <p class="reader-strong">{{ word.headword }}</p>
            <template v-for="field in localWordFields" :key="field">
              <p v-if="word[field].length">{{ copy.field[field] }} · {{ word[field].join(' / ') }}</p>
            </template>
          </div>
        </div>
      </div>
      <template v-else>
        <div class="reader-toolbar">
          <button v-for="(group,index) in model.data.chapters" :key="group.level" :aria-pressed="model.chapter===index"
            :class="{chosen:model.chapter===index}" :data-outline-level="group.level" @click="model.chapter=index">{{ group.label }}</button>
        </div>
        <div class="reader-grid">
          <div class="reader-card" v-for="(row,index) in chapter.lessons" :key="row.contentCode" :data-outline-unit="row.contentCode">
            <p class="reader-strong">{{ index+1 }} · {{ row.title }}</p>
            <p>{{ row.goal }}</p>
            <p v-if="row.prerequisites.length" class="reader-hint">{{ copy.needs }} · {{ row.prerequisites.map(title).join(' / ') }}</p>
            <button data-outline-open @click="reader.load(row)">{{ copy.read }}</button>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.outline-reader,.reader-body,.reader-card,.reader-grid { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:var(--v2-space-3,1em); }
.outline-reader { padding:var(--v2-space-4,1em); color:var(--v2-ink); background:var(--v2-surface); line-height:1.65; overflow-wrap:anywhere; }
.reader-toolbar { display:flex; align-items:center; gap:var(--v2-space-2,.6em); flex-wrap:wrap; }
.reader-card { align-content:start; padding:var(--v2-space-4,1em); border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); background:var(--v2-card); }
.reader-grid { grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr)); }
.reader-toolbar button,.reader-card button { justify-self:start; max-width:100%; min-height:2.8rem; margin:0; padding:var(--v2-space-2,.6em) var(--v2-space-3,1em); border-radius:var(--v2-radius-lg); border:1px solid var(--v2-line); color:var(--v2-brand); background:var(--v2-card); font:inherit; line-height:1.4; white-space:normal; cursor:pointer; }
.reader-toolbar button.chosen { border-color:var(--v2-brand); background:var(--v2-soft); font-weight:700; }
.reader-title { font-weight:700; font-size:var(--v2-text-lg,1.25em); }
.reader-strong { font-weight:700; }
.reader-tag { color:var(--v2-brand); font-weight:700; }
.reader-hint { color:var(--v2-mut); font-size:var(--v2-text-sm); }
.outline-reader p,.outline-reader h2 { margin:0; }
.outline-reader button::after { border:none; }
</style>
