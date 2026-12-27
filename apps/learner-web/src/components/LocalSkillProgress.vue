<script setup lang="ts">
import { computed,nextTick,onBeforeUnmount,onMounted,reactive,shallowReactive,watch } from 'vue'
import type { SkillRepairLink } from '../../../../packages/domain/src/local-practice/repair-link'
import { localPracticeCopy,localProgressCopy } from '@englishflow/i18n/local-practice'
import { bindProgress,type ProgressState } from '../../../../packages/domain/src/local-practice/progress'
import { skillsRoute } from '../../../../packages/domain/src/local-practice/account'
import { useLearningUi } from '../platform/learning-ui'
import { apiClient } from '../api/client'
const {locale}=useLearningUi()
const props=defineProps<{readOnly?:boolean,revision?:number,mistakesOnly?:boolean,target?:SkillRepairLink}>()
const emit=defineEmits<{saved:[],open:[value:string]}>()
const t=computed(()=>localPracticeCopy(locale.value))
const copy=computed(()=>localProgressCopy(locale.value))
const model=shallowReactive<ProgressState>({busy:false,pending:false,revision:0})
const selected=reactive<Record<string,number>>({})
const rows=computed(()=>model.report?.mistakes.filter(row=>!props.target || row.paper+'-'+row.question===props.target)??[])
watch(()=>model.report,async report=>{
  if(!props.target || !report) return
  await nextTick()
  const node=document.querySelector<HTMLElement>('[data-skill-target="true"]')
  node?.focus({preventScroll:true})
  node?.scrollIntoView({block:'center'})
})
const progress=bindProgress(model,skillsRoute,(path,command,key)=>
  command?apiClient.post(path,command,{headers:{'Idempotency-Key':key!}}):apiClient.get(path),
  ()=>emit('saved'),!!props.readOnly)
const paper=(name:string)=>name==='checkpoint'?t.value.checkpoint:name
const date=(time:number)=>new Date(time).toLocaleString(locale.value)
function recheck() {
  if(!document.hidden && !model.busy && !model.pending) void progress.refresh()
}
watch(()=>props.revision,value=>{
  if(value!==undefined && value!==model.revision) recheck()
})
onMounted(()=>{
  document.addEventListener('visibilitychange',recheck)
  void progress.refresh()
})
onBeforeUnmount(()=>{
  document.removeEventListener('visibilitychange',recheck)
  progress.dispose()
})
</script>

<template>
  <section class="skill-progress" data-skill-progress>
    <div class="progress-row">
      <h2 class="progress-title">{{ mistakesOnly ? copy.mistakes : copy.title }}</h2>
      <button data-skill-progress-refresh :disabled="model.busy" @click="progress.refresh()">{{ model.pending ? copy.retry : copy.refresh }}</button>
    </div>
    <p class="progress-note">{{ copy.separate }}</p>
    <p v-if="!mistakesOnly" class="progress-note">{{ copy.source }}</p>
    <p v-if="model.error" data-skill-progress-error role="alert">{{ copy[model.error] }}</p>
    <p v-else-if="model.busy" role="status">{{ copy.loading }}</p>
    <p v-else-if="model.feedback" role="status" data-repair-feedback>{{ copy[model.feedback] }}</p>
    <template v-if="model.report">
      <template v-if="!mistakesOnly">
      <div class="progress-grid" data-skill-totals>
        <p>{{ copy.exams }} · {{ model.report.exams }}</p>
        <p>{{ copy.expired }} · {{ model.report.expired }}</p>
        <p>{{ copy.dictation }} · {{ model.report.dictationMatches }}/{{ model.report.dictations }}</p>
        <p>{{ copy.writing }} · {{ model.report.writings }}</p>
        <div v-if="model.report.speaking" class="progress-row speaking-summary" data-speak-summary>
          <span>{{ copy.repeat }} ·&nbsp;{{ model.report.speaking.repeat }}</span>
          <span>{{ copy.shadow }} ·&nbsp;{{ model.report.speaking.shadow }}</span>
          <span>{{ copy.wantPractice }} ·&nbsp;{{ model.report.speaking.again }}</span>
        </div>
        <p>{{ copy.matches }} · {{ model.report.repairMatches }}/{{ model.report.repairs }}</p>
      </div>
      <p v-if="!model.report.skills.length">{{ copy.empty }}</p>
      <div v-else class="progress-grid">
        <div v-for="row in model.report.skills" :key="row.paper+row.skill" class="progress-cell" data-skill-summary>
          <p class="progress-strong">{{ paper(row.paper) }} · {{ t[row.skill] }}</p>
          <p>{{ copy.accuracy }} · {{ row.correct }} / {{ row.total }}</p>
          <p v-if="row.unanswered" class="progress-note">{{ copy.unanswered }} · {{ row.unanswered }}</p>
          <p v-if="row.unclassified" class="progress-note">{{ copy.unclassified }} · {{ row.unclassified }}</p>
        </div>
      </div>
      <h2 class="progress-title">{{ copy.mistakes }}</h2>
      </template>
      <p class="progress-note">{{ copy.schedule }}</p>
      <p v-if="!rows.length" :data-skill-target="target ? 'true' : undefined" tabindex="-1">
        {{ target ? copy.changed : model.report.exams ? copy.none : copy.empty }}
      </p>
      <div v-for="row in rows" :key="row.paper+row.question" class="progress-cell"
        :data-skill-target="target ? 'true' : undefined" tabindex="-1"
        :data-repair="row.paper+'-'+row.question" :data-repair-state="row.state">
        <p class="progress-strong">{{ paper(row.paper) }} · {{ t[row.skill] }} · {{ copy.question }} {{ row.question+1 }} · {{ copy.count }} {{ row.wrongCount }}</p>
        <p>{{ copy[row.state] }}<template v-if="row.due"> · {{ copy.due }}</template><template v-else-if="row.nextAt"> · {{ copy.next }} {{ date(row.nextAt) }}</template></p>
        <button v-if="readOnly && row.due && row.exercise && row.variantRef"
          data-open-skill-repair :disabled="model.busy" @click="emit('open',row.paper+'-'+row.question)">{{ copy.practice }}</button>
        <template v-else-if="!readOnly && row.exercise && row.variantRef">
          <p data-repair-stem>{{ row.exercise.stem }}</p>
          <div class="progress-row">
            <button v-for="(option,index) in row.exercise.options" :key="option" :data-repair-option="index"
              :aria-pressed="selected[row.variantRef]===index" :disabled="model.busy"
              :class="{selected:selected[row.variantRef]===index}" @click="selected[row.variantRef!]=index">{{ option }}</button>
          </div>
          <button data-repair-submit :disabled="model.busy || selected[row.variantRef]===undefined"
            @click="progress.answer(row,selected[row.variantRef]!)">{{ copy.repair }}</button>
        </template>
        <p v-else-if="row.due">{{ copy.active }}</p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.skill-progress,.progress-grid,.progress-cell { display:grid; grid-template-columns:minmax(0,1fr); gap:var(--v2-space-3,1em); min-width:0; overflow-wrap:anywhere; }
.skill-progress { line-height:1.6; background:var(--v2-card); color:var(--v2-ink); padding:var(--v2-space-4,1em); border-radius:var(--v2-radius-lg); }
.progress-cell { padding:var(--v2-space-3,1em); border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); align-content:start; }
.progress-grid { grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr)); }
.progress-row { display:flex; flex-wrap:wrap; align-items:center; gap:var(--v2-space-2,.6em); }
.speaking-summary { grid-column:1/-1; }
.speaking-summary > * { max-width:100%; overflow-wrap:normal; }
.progress-note { color:var(--v2-mut); font-size:var(--v2-text-sm); }
.progress-strong,.progress-title { font-weight:700; }
.progress-title { font-size:var(--v2-text-lg,1.15em); }
.skill-progress button { justify-self:start; max-width:100%; min-height:2.8rem; margin:0; padding:var(--v2-space-2,.6em) var(--v2-space-3,1em); border-radius:var(--v2-radius-lg); border:1px solid var(--v2-line); color:var(--v2-brand); background:var(--v2-card); font:inherit; line-height:1.4; white-space:normal; cursor:pointer; }
.skill-progress button.selected { border-color:var(--v2-brand); background:var(--v2-soft); font-weight:700; }
.skill-progress button[disabled] { opacity:.55; }
.skill-progress button::after { border:none; }
.skill-progress p,.skill-progress h2 { margin:0; }
</style>
