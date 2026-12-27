<script setup lang="ts">
import { computed,ref,watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import type {LocalOutlineBook} from '@englishflow/contracts'
import { authLocale } from '../auth/i18n'
import { programText } from '../../../../packages/i18n/src/local-program'
import { programIssue,programLevels,seedProgram,fromSource,flatten,moveProgramEntry,canRemove,
  type Program,type Source,type Chapter,type Course } from '../../../../packages/domain/src/local-program'

const props=defineProps<{sources:ReadonlyMap<string,Source>;book:LocalOutlineBook;editable:boolean}>()
const program=defineModel<Program>()
const t=computed(()=>programText(authLocale.value))
const c=ref(0),h=ref(0),l=ref(0)
const nextSource=ref(''),target=ref(''),notice=ref(''),preview=ref(false)
const course=computed(()=>program.value?.courses[c.value])
const chapter=computed(()=>course.value?.chapters[h.value])
const lesson=computed(()=>chapter.value?.lessons[l.value])
const all=computed(()=>program.value?flatten(program.value):[])
const previous=computed(()=>all.value.slice(0,all.value.findIndex(row=>row.contentCode===lesson.value?.contentCode)))
const selected=computed(()=>lesson.value?props.sources.get(lesson.value.contentCode):undefined)
const available=computed(()=>{
  const used=new Set(all.value.map(row=>row.contentCode))
  return [...props.sources.values()].filter(row=>row.level===chapter.value?.level&&!used.has(row.contentCode))
})
const targets=computed(()=>program.value?.courses.flatMap((row,ci)=>row.chapters.map((section,hi)=>({
  section,ci,hi,label:row.title+' · '+section.label
}))).filter(ref=>ref.section.level===chapter.value?.level&&ref.section!==chapter.value&&ref.section.lessons.length<100)??[])
const problem=computed(()=>program.value?programIssue(program.value,props.sources):undefined)
const indices=computed(()=>[
  {key:'course',values:program.value?.courses??[],selected:c.value,position:coursePos,limit:12},
  {key:'chapter',values:course.value?.chapters??[],selected:h.value,position:chapterPos,limit:24},
  {key:'unit',values:chapter.value?.lessons??[],selected:l.value,position:lessonPos,limit:100},
] as const)
const coursePos=ref(1),chapterPos=ref(1),lessonPos=ref(1)
type Part='course'|'chapter'|'unit'
watch(program,()=>{c.value=h.value=l.value=0;notice.value='';preview.value=false})
watch(course,()=>{h.value=l.value=0},{flush:'sync'})
watch(chapter,()=>{l.value=0;nextSource.value='';target.value=''},{flush:'sync'})
watch([c,h,l],()=>{coursePos.value=c.value+1;chapterPos.value=h.value+1;lessonPos.value=l.value+1;notice.value=''})
const change=(part:Part,index:number)=>{if(part==='course')c.value=index;else if(part==='chapter')h.value=index;else l.value=index}
const title=(item:Course|Chapter|{title:string})=>'label' in item?item.label:item.title
function initialize(){
  if(!props.editable||program.value)return
  try{program.value=seedProgram(props.book,props.sources,t.value)}catch{notice.value=t.value.changed}
}
function addCourse(){
  if(!props.editable || !program.value || program.value.courses.length>=12)return
  program.value.courses.push({courseId:'c-'+crypto.randomUUID(),title:t.value.titleNew,goal:t.value.goalNew,chapters:[]})
  c.value=program.value.courses.length-1
}
function addChapter(){
  if(!props.editable||!course.value||course.value.chapters.length>=24)return
  course.value.chapters.push({chapterId:'h-'+crypto.randomUUID(),level:'A1',label:t.value.chapterNew,lessons:[]})
  h.value=course.value.chapters.length-1
}
function addLesson(){
  const source=available.value.find(item=>item.contentCode===nextSource.value)
  if(!props.editable||!source||!chapter.value||chapter.value.lessons.length>=100)return
  chapter.value.lessons.push(fromSource(source))
  l.value=chapter.value.lessons.length-1
  nextSource.value=''
}
function move(part:Part){
  if(!props.editable||!program.value)return
  if(part==='course')c.value=moveProgramEntry(program.value.courses,c.value,coursePos.value-1)
  if(part==='chapter'&&course.value)h.value=moveProgramEntry(course.value.chapters,h.value,chapterPos.value-1)
  if(part==='unit'&&chapter.value)l.value=moveProgramEntry(chapter.value.lessons,l.value,lessonPos.value-1)
}
function transfer(){
  const destination=targets.value.find(x=>x.section.chapterId===target.value)
  if(!props.editable||!chapter.value||!lesson.value||!destination)return
  destination.section.lessons.push(chapter.value.lessons.splice(l.value,1)[0])
  c.value=destination.ci
  h.value=destination.hi
  l.value=destination.section.lessons.length-1
  target.value=''
}
async function remove(part:Part){
  if(!props.editable||!program.value)return
  const focus=program.value
  const removed=part==='course'?course.value?.chapters.flatMap(ch=>ch.lessons):
    part==='chapter'?chapter.value?.lessons:lesson.value?[lesson.value]:[]
  if(!removed||!canRemove(program.value,removed)){notice.value=t.value.inUse;return}
  try{await ElMessageBox.confirm(t.value.confirmRemove,t.value.remove,{type:'warning'})}catch{return}
  if(!props.editable||program.value!==focus)return
  if(part==='course'&&program.value.courses.length>1){program.value.courses.splice(c.value,1);c.value=0}
  if(part==='chapter'&&course.value){course.value.chapters.splice(h.value,1);h.value=0}
  if(part==='unit'&&chapter.value){chapter.value.lessons.splice(l.value,1);l.value=0}
  notice.value=''
}
</script>
<template>
  <el-card shadow="never" data-program-editor>
    <div class="panel">
      <el-space wrap>
        <strong>{{ t.title }}</strong>
        <el-tag data-program-count>{{ t.available }} {{ sources.size }} · {{ t.linked }} {{ all.length }}</el-tag>
        <el-button v-if="program" @click="preview=!preview" data-program-preview>{{ preview?t.edit:t.preview }}</el-button>
        <el-button v-if="!program&&editable" type="primary" data-program-enable @click="initialize">{{ t.enable }}</el-button>
      </el-space>
      <p>{{ program?t.durationNote:t.intro }}</p>
      <el-alert v-if="notice||problem" type="warning" :closable="false" data-program-problem
        :title="notice || (problem?t[problem]:'')"/>
      <template v-if="program">
        <div class="selectors">
          <div v-for="part in indices" :key="part.key" class="group">
            <strong>{{ t[part.key] }} · {{ part.values.length }}</strong>
            <el-select v-if="part.values.length" :aria-label="t[part.key]" :model-value="part.selected" filterable
              :data-program-select="part.key" @change="(i:number)=>change(part.key,i)">
              <el-option v-for="(row,index) in part.values" :key="index" :value="index"
                :label="(index+1)+' · '+title(row)" :data-program-entry="part.key+'-'+index"/>
            </el-select>
            <template v-if="!preview&&editable&&part.values.length">
              <el-space wrap>
                <el-input-number v-model="part.position.value" :aria-label="t.order" :min="1" :max="part.values.length"
                  :precision="0" :data-program-position="part.key" size="small"/>
                <el-button size="small" :data-program-move="part.key" @click="move(part.key)">{{ t.move }}</el-button>
              </el-space>
              <el-button size="small" :disabled="part.key==='course'&&part.values.length===1" :data-program-remove="part.key"
                @click="remove(part.key)">{{ t.remove }}</el-button>
            </template>
          </div>
        </div>
        <template v-if="!preview && editable">
          <el-space wrap>
            <el-button data-program-add-course :disabled="program.courses.length>=12" @click="addCourse">{{ t.addCourse }}</el-button>
            <el-button data-program-add-chapter :disabled="!course||course.chapters.length>=24" @click="addChapter">{{ t.addChapter }}</el-button>
          </el-space>
          <el-form label-position="top">
            <div class="pair" v-if="course">
              <el-form-item :label="t.course+' · '+t.name"><el-input data-program-course-title v-model="course.title" maxlength="160"/></el-form-item>
              <el-form-item :label="t.course+' · '+t.goal"><el-input data-program-course-goal v-model="course.goal" maxlength="512"/></el-form-item>
            </div>
            <template v-if="chapter">
              <div class="pair">
                <el-form-item :label="t.chapter+' · '+t.name"><el-input data-program-chapter-label v-model="chapter.label" maxlength="160"/></el-form-item>
                <el-form-item :label="t.label"><el-select data-program-level v-model="chapter.level" :disabled="!!chapter.lessons.length" @change="nextSource=''">
                  <el-option v-for="level in programLevels" :key="level" :value="level" :label="level" :data-program-level-option="level"/>
                </el-select></el-form-item>
              </div>
              <el-form-item :label="t.addUnit">
                <div class="inline">
                  <el-select v-model="nextSource" filterable clearable data-program-source :placeholder="available.length?t.choose:t.noMore">
                    <el-option v-for="row in available" :key="row.contentCode" :value="row.contentCode"
                      :label="row.title+' · '+row.level" :data-program-option="row.contentCode"/>
                  </el-select>
                  <el-button data-program-add-unit :disabled="!nextSource||chapter.lessons.length>=100" @click="addLesson">{{ t.add }}</el-button>
                </div>
              </el-form-item>
            </template>
            <template v-if="lesson">
              <div class="pair">
                <el-form-item :label="t.unit+' · '+t.name"><el-input data-program-unit-title v-model="lesson.title" maxlength="160"/></el-form-item>
                <el-form-item :label="t.unit+' · '+t.goal"><el-input data-program-unit-goal v-model="lesson.goal" maxlength="512"/></el-form-item>
                <el-form-item :label="t.minutes"><el-input-number data-program-minutes v-model="lesson.minutes" :min="1" :max="180" :precision="0"/></el-form-item>
                <el-form-item :label="t.before">
                  <el-select data-program-before v-model="lesson.prerequisites" multiple filterable clearable :multiple-limit="12" :placeholder="t.skip">
                    <el-option v-for="row in previous" :key="row.contentCode" :value="row.contentCode" :label="row.title" :data-program-prerequisite="row.contentCode"/>
                  </el-select>
                </el-form-item>
              </div>
              <el-form-item v-if="targets.length" :label="t.moveTo"><div class="inline">
                <el-select data-program-destination filterable v-model="target">
                  <el-option v-for="row in targets" :key="row.section.chapterId" :value="row.section.chapterId" :label="row.label"/>
                </el-select>
                <el-button :disabled="!target" data-program-transfer @click="transfer">{{ t.move }}</el-button>
              </div></el-form-item>
            </template>
          </el-form>
        </template>
        <div v-if="course && chapter && lesson && selected" class="summary" data-program-binding>
          <strong>{{ course.title }} · {{ chapter.label }} · {{ lesson.title }}</strong>
          <p>{{ lesson.goal }} · {{ t.minutes }} {{ lesson.minutes }}</p>
          <p v-if="lesson.prerequisites.length">{{ t.before }} · {{ lesson.prerequisites.map(key=>all.find(lesson=>lesson.contentCode===key)?.title??key).join(' · ') }}</p>
          <p>{{ t.source }} · {{ selected.title }} · {{ selected.contentCode }} · {{ t.reference }} {{ selected.sourceVersion }}</p>
          <p>{{ t.rights }} · {{ selected.mediaCount?t.media+' '+selected.mediaCount:t.noMedia }}</p>
        </div>
        <p v-else>{{ t.noSelection }}</p>
      </template>
    </div>
  </el-card>
</template>
<style scoped>
.panel,.group,.summary {display:grid;gap:var(--v2-space-2,8px);min-width:0;overflow-wrap:anywhere}
.panel p { margin:0;line-height:1.6 }
.selectors,.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:var(--v2-space-3,12px)}
.inline{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--v2-space-2,8px);width:100%}
.group{align-content:start;padding:var(--v2-space-3,12px);border:1px solid var(--el-border-color);border-radius:var(--el-border-radius-base)}
.group :deep(.el-button){margin:0;justify-self:start}
.summary{background:var(--el-fill-color-light);padding:var(--v2-space-3,12px);border-radius:var(--el-border-radius-base)}
</style>
