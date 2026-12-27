<script setup lang="ts">
import { computed,onMounted,onBeforeUnmount,shallowReactive,ref,defineAsyncComponent } from 'vue'
import { visibleProgram } from '../../../../packages/domain/src/local-program'
import { programText } from '../../../../packages/i18n/src/local-program'
import { workbookCopy } from '../../../../packages/i18n/src/local-workbook'
import { localOutlineCopy } from '@englishflow/i18n/local-outline'
import { localWordFields,outlineReader,type OutlineReader } from '../../../../packages/domain/src/local-outline'
import { mobileApiClient } from '../api/client'
import { b10UiLocale as locale } from '../platform/b10-foundation'
const copy=computed(()=>localOutlineCopy(locale.value))
const LocalWorkbook=defineAsyncComponent(()=>import('./LocalWorkbook.vue'))
const books=ref(false)
const startCode=ref<string>()
const labels=computed(()=>programText(locale.value))
const activeCourse=ref('')
const activeChapter=ref('')
const viewKey='local-outline.workbooks'
try {books.value=sessionStorage.getItem(viewKey)==='1'}catch{/* default to chapter reading */}
function showBooks(value:boolean,code?:string) {
  startCode.value=code
  books.value=value
  try {if(value)sessionStorage.setItem(viewKey,'1');else sessionStorage.removeItem(viewKey)}catch{/* memory only */}
  if(!value)void reader.load()
}
const model=shallowReactive<OutlineReader>({busy:false,chapter:0})
const reader=outlineReader(model,path=>mobileApiClient.request(path),visibleProgram)
const courses=computed(()=>model.data?.program?.courses)
const selectedCourse=computed(()=>courses.value?.find(c=>c.courseId===activeCourse.value)??courses.value?.[0])
const selectedChapter=computed(()=>selectedCourse.value?.chapters.find(ch=>ch.chapterId===activeChapter.value)??selectedCourse.value?.chapters[0])
const entries=computed(()=>courses.value?.flatMap(c=>c.chapters.flatMap(ch=>ch.lessons))??[])
const currentLesson=computed(()=>entries.value.find(row=>row.contentCode===model.data?.lesson?.contentCode))
function enter(code:string) {
  if(code.startsWith('lab.practice.workbook.'))return showBooks(true,code)
  const unit=model.data?.chapters.flatMap(ch=>ch.lessons).find(row=>row.contentCode===code)
  if(unit)void reader.load(unit)
}
const chapter=computed(()=>model.data?.chapters[model.chapter])
const lesson=computed(()=>model.data?.lesson)
const title=(id:string)=>entries.value.find(row=>row.contentCode===id)?.title??model.data?.chapters.flatMap(item=>item.lessons).find(row=>row.contentCode===id)?.title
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
  <LocalWorkbook v-if="books" :start-code="startCode" @close="showBooks(false)" />
  <view v-else class="outline-reader" data-outline-reader>
    <view class="reader-toolbar">
      <button data-outline-books @click="showBooks(true)">{{ workbookCopy(locale).shelf }}</button>
      <text class="reader-tag">{{ copy.lab }} · {{ copy.reader }}</text>
      <button :disabled="model.busy" data-outline-refresh @click="reader.load()">{{ lesson ? copy.back : copy.refresh }}</button>
    </view>
    <text role="status" v-if="model.busy">{{ copy.loading }}</text>
    <text role="alert" v-else-if="model.error" data-outline-error>{{ copy[model.error] }}</text>
    <template v-else-if="model.data && chapter">
      <text class="reader-title">{{ courses?labels.title:model.data.title }} · {{ copy.version }} {{ model.data.version }}</text>
      <text class="reader-hint">{{ courses?labels.durationNote:copy.study }}</text>
      <view class="reader-body" v-if="lesson" :data-outline-lesson="lesson.contentCode">
        <text class="reader-title">{{ currentLesson?.title??lesson.title }}</text>
        <text>{{ currentLesson?.goal??lesson.goal }} · {{ copy.binding }} {{ lesson.sourceVersion }}</text>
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
      <template v-else-if="courses && selectedCourse && selectedChapter">
        <view class="reader-toolbar">
          <button v-for="course in courses" :key="course.courseId" :aria-pressed="selectedCourse.courseId===course.courseId"
            :class="{chosen:selectedCourse.courseId===course.courseId}" :data-program-course="course.courseId"
            @click="activeCourse=course.courseId;activeChapter=''">{{ course.title }}</button>
        </view>
        <text class="reader-hint">{{ selectedCourse.goal }}</text>
        <view class="reader-toolbar">
          <button v-for="group in selectedCourse.chapters" :key="group.chapterId" :aria-pressed="selectedChapter.chapterId===group.chapterId"
            :data-outline-level="selectedCourse.courseId==='daily'?group.level:undefined"
            :class="{chosen:selectedChapter.chapterId===group.chapterId}" :data-program-chapter="group.chapterId"
            @click="activeChapter=group.chapterId">{{ group.label }} · {{ group.lessons.length }}</button>
        </view>
        <view class="reader-grid">
          <view class="reader-card" v-for="(row,index) in selectedChapter.lessons" :key="row.contentCode"
            :data-outline-unit="row.contentCode" :data-program-unit="row.contentCode">
            <text class="reader-strong">{{ index+1 }} · {{ row.title }}</text>
            <text>{{ row.goal }}</text>
            <text class="reader-hint">{{ selectedChapter.level }} · {{ labels.minutes }} {{ row.minutes }}</text>
            <text class="reader-hint" v-if="row.prerequisites.length">{{ labels.before }} · {{ row.prerequisites.map(title).join(' / ') }}</text>
            <button data-outline-open @click="enter(row.contentCode)">{{ row.contentCode.startsWith('lab.practice.workbook.')?labels.practice:labels.read }}</button>
          </view>
        </view>
      </template>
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
