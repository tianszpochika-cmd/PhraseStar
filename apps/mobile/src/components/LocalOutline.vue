<script setup lang="ts">
import { computed,onMounted,onBeforeUnmount,shallowReactive,ref,defineAsyncComponent } from 'vue'
import { workbookCopy } from '../../../../packages/i18n/src/local-workbook'
import { localOutlineCopy } from '@englishflow/i18n/local-outline'
import { localWordFields,outlineReader,type OutlineReader } from '../../../../packages/domain/src/local-outline'
import { mobileApiClient } from '../api/client'
import { b10UiLocale as locale } from '../platform/b10-foundation'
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
const reader=outlineReader(model,path=>mobileApiClient.request(path))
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
  <view v-else class="outline-reader" data-outline-reader>
    <view class="reader-toolbar">
      <button data-outline-books @click="showBooks(true)">{{ workbookCopy(locale).shelf }}</button>
      <text class="reader-tag">{{ copy.lab }} · {{ copy.reader }}</text>
      <button :disabled="model.busy" data-outline-refresh @click="reader.load()">{{ lesson ? copy.back : copy.refresh }}</button>
    </view>
    <text role="status" v-if="model.busy">{{ copy.loading }}</text>
    <text role="alert" v-else-if="model.error" data-outline-error>{{ copy[model.error] }}</text>
    <template v-else-if="model.data && chapter">
      <text class="reader-title">{{ model.data.title }} · {{ copy.version }} {{ model.data.version }}</text>
      <text class="reader-hint">{{ copy.study }}</text>
      <view class="reader-body" v-if="lesson" :data-outline-lesson="lesson.contentCode">
        <text class="reader-title">{{ lesson.title }}</text>
        <text>{{ lesson.goal }} · {{ copy.binding }} {{ lesson.sourceVersion }}</text>
        <view class="reader-card">
          <text v-for="(paragraph,i) in lesson.paragraphs" :key="i" data-outline-paragraph>{{ paragraph }}</text>
        </view>
        <text>{{ copy.grammar }} · {{ lesson.grammar }}</text>
        <text class="reader-title">{{ copy.words }}</text>
        <view class="reader-grid">
          <view v-for="word in lesson.words" :key="word.headword" class="reader-card" data-outline-word>
            <text class="reader-strong">{{ word.headword }}</text>
            <template v-for="field in localWordFields" :key="field">
              <text v-if="word[field].length">{{ copy.field[field] }} · {{ word[field].join(' / ') }}</text>
            </template>
          </view>
        </view>
      </view>
      <template v-else>
        <view class="reader-toolbar">
          <button v-for="(group,index) in model.data.chapters" :key="group.level" :aria-pressed="model.chapter===index"
            :class="{chosen:model.chapter===index}" :data-outline-level="group.level" @click="model.chapter=index">{{ group.label }}</button>
        </view>
        <view class="reader-grid">
          <view class="reader-card" v-for="(row,index) in chapter.lessons" :key="row.contentCode" :data-outline-unit="row.contentCode">
            <text class="reader-strong">{{ index+1 }} · {{ row.title }}</text>
            <text>{{ row.goal }}</text>
            <text v-if="row.prerequisites.length" class="reader-hint">{{ copy.needs }} · {{ row.prerequisites.map(title).join(' / ') }}</text>
            <button data-outline-open @click="reader.load(row)">{{ copy.read }}</button>
          </view>
        </view>
      </template>
    </template>
  </view>
</template>

<style scoped>
.outline-reader,.reader-body,.reader-card,.reader-grid { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:var(--v2-space-3,1em); }
.outline-reader { padding:var(--v2-space-4,1em); padding-block-end:calc(var(--v2-space-5,1.5em) + max(var(--window-bottom,4.5rem),env(safe-area-inset-bottom,0px))); color:var(--v2-ink); background:var(--v2-surface); line-height:1.65; overflow-wrap:anywhere; }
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
