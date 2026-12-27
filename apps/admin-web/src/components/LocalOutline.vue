<script setup lang="ts">
import { computed,onBeforeUnmount,onMounted,reactive,ref,shallowRef,watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import type { LocalOutlineBook,LocalOutlineCommand,LocalOutlineReceipt,LocalOutlineWorkspace,LocalOutlineProgram } from '@englishflow/contracts'
import { sourceIndex,programIssue,type Program,type Source } from '../../../../packages/domain/src/local-program'
import { programText } from '../../../../packages/i18n/src/local-program'
import LocalProgramEditor from './LocalProgramEditor.vue'
import { localOutlineCopy } from '@englishflow/i18n/local-outline'
import { localWordFields,localWordProblem,outlineFailure,validateWord } from '../../../../packages/domain/src/local-outline'
import { authLocale } from '../auth/i18n'
import { useAdminStore } from '../stores/admin'
import { adminClient } from '../api/client'
import { maxReviewBytes,reviewCopy } from '../domain/local-curriculum'
import { downloadFile } from '../domain/local-course-export'
import { confirmDiscard,useUnsavedChanges } from '../platform/unsaved'

type Mutable<T> = T extends readonly (infer E)[] ? Mutable<E>[] : T extends object ? {[P in keyof T]:Mutable<T[P]>} : T
type Book = Mutable<LocalOutlineBook>
type Action = LocalOutlineCommand['action']
const path='/admin/content-commands/curriculum/outline'
const session=useAdminStore()
const generation=session.authGeneration
const can=(permission:string)=>session.isAuthenticated && session.can('content:'+permission)
const copy=computed(()=>localOutlineCopy(authLocale.value))
const workspace=shallowRef<LocalOutlineWorkspace>()
const book=ref<Book>()
const program=ref<Program>()
const sources=shallowRef<ReadonlyMap<string,Source>>(new Map())
const programError=computed(()=>program.value && programIssue(program.value,sources.value))
const busy=ref(false)
const feedback=ref<'saved'|'staged'|ReturnType<typeof outlineFailure>>()
const pending=shallowRef<{body:LocalOutlineCommand,key:string}>()
const current=computed(()=>workspace.value?.versions.find(entry=>entry.version===workspace.value?.selected))
const dirty=computed(()=>!!book.value && (JSON.stringify(book.value)!==JSON.stringify(workspace.value?.book)
  || JSON.stringify(program.value)!==JSON.stringify(workspace.value?.program)))
useUnsavedChanges(dirty)
const locked=computed(()=>busy.value || !!pending.value)
const editable=computed(()=>!locked.value && can('write') && workspace.value?.latest===workspace.value?.selected)
const ci=ref(0),ui=ref(0),wi=ref(0),position=ref(1)
const chapter=computed(()=>book.value?.chapters[ci.value])
const unit=computed(()=>chapter.value?.lessons[ui.value])
const word=computed(()=>unit.value?.words[wi.value])
const lexicalInputs=reactive({forms:'',derivations:'',collocations:'',synonyms:'',examples:''})
function inlineError(field:typeof localWordFields[number]) {
  const issue=word.value && localWordProblem(field,word.value[field])
  return issue?copy.value[issue]:''
}
watch(word,current=>{
  for(const field of localWordFields) lexicalInputs[field]=current ? current[field].join('\n') : ''
},{immediate:true})
watch(ci,()=>{ui.value=0;wi.value=0;position.value=1})
watch(ui,()=>{wi.value=0;position.value=ui.value+1})
const prior=computed(()=>{
  const all=book.value?.chapters.flatMap(ch=>ch.lessons)??[]
  return all.slice(0,all.findIndex(item=>item.contentCode===unit.value?.contentCode))
})
const actions=computed(()=>{
  const state=current.value?.status
  const list:Action[]=[]
  if(locked.value || !workspace.value) return list
  if(editable.value && !programError.value) list.push('SAVE')
  if(dirty.value) return list
  if(!editable.value && can('write') && current.value) list.push('RESTORE')
  if(state==='PUBLISHED' && can('publish')) list.push('WITHDRAW')
  if(state==='ARCHIVED' && can('publish')) list.push('ROLLBACK')
  if(workspace.value.selected!==workspace.value.latest) return list
  if(state==='DRAFT' && can('write')) list.push('SUBMIT')
  if(state==='SUBMITTED' && can('review:first')) list.push('APPROVE_FIRST','REJECT')
  if(state==='FIRST_APPROVED' && can('review:final')) list.push('APPROVE_FINAL','REJECT')
  if(state==='FINAL_APPROVED' && can('publish')) list.push('PUBLISH')
  return list
})
const file=ref<HTMLInputElement>()
let closed=false
const alive=()=> !closed && session.authGeneration===generation && session.isAuthenticated
function clone<T>(data:T):Mutable<T> { return JSON.parse(JSON.stringify(data)) as Mutable<T> }
function check(ok:unknown): asserts ok { if(!ok) throw new Error('Invalid outline') }
function exact(value:object,names:string[]) {
  check(Object.keys(value).length===names.length && names.every(name=>Object.hasOwn(value,name)))
}
function valid(data:Book,original:LocalOutlineBook) {
  exact(data,['title','chapters'])
  check(data.chapters.length===3 && data.title.trim())
  const seen=new Set<string>()
  const sources=new Map(original.chapters.flatMap(group=>group.lessons.map(row=>[row.contentCode,{row,level:group.level}] as const)))
  for(const [index,group] of data.chapters.entries()){
    exact(group,['level','label','lessons'])
    check(group.level===original.chapters[index]?.level && group.label.trim() && group.lessons.length===30)
    for(const row of group.lessons) {
      exact(row,['contentCode','sourceVersion','sourceDigest','title','goal','prerequisites','words','skills'])
      const source=sources.get(row.contentCode)
      check(source && source.level===group.level && source.row.sourceDigest===row.sourceDigest
        && row.sourceVersion===source.row.sourceVersion && JSON.stringify(row.skills)===JSON.stringify(source.row.skills)
        && !seen.has(row.contentCode) && row.title.trim() && row.goal.trim() && row.words.length===5
        && row.prerequisites.length<=12 && new Set(row.prerequisites).size===row.prerequisites.length
        && row.prerequisites.every(code=>seen.has(code)))
      row.words.forEach((value,i)=>{validateWord(value);check(value.headword===source.row.words[i]?.headword)})
      seen.add(row.contentCode)
    }
  }
}
function move() {
  const rows=chapter.value?.lessons
  if(!editable.value || !rows || !Number.isInteger(position.value) || position.value<1 || position.value>rows.length) return
  const row=rows.splice(ui.value,1)[0]
  if(row) {rows.splice(position.value-1,0,row);ui.value=position.value-1}
}
function setWords(field:typeof localWordFields[number],value:string) {
  if(word.value && editable.value) word.value[field]=value.split(/\r?\n/).map(item=>item.trim()).filter(Boolean)
}
function exportCopy() {
  if(!book.value || !workspace.value) return
  try {
    valid(book.value,workspace.value.book)
    check(!programError.value)
    downloadFile(new TextEncoder().encode(JSON.stringify({book:book.value,program:program.value},null,2)),'application/json','local-outline.json')
  } catch { feedback.value='invalid' }
}
async function importCopy() {
  const input=file.value
  const selected=input?.files?.[0]
  if(input) input.value=''
  if(!selected || !editable.value || !workspace.value || !await confirmDiscard(dirty.value)) return
  busy.value=true
  try {
    check(selected.size>0 && selected.size<=maxReviewBytes && /\.json$/i.test(selected.name))
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer())
    if(!alive()) return
    const parsed=JSON.parse(text) as {book?:Book,curriculum?:unknown,program?:Program}
    if(parsed.program!==undefined) {
      check(!parsed.curriculum && !programIssue(parsed.program,sources.value))
    } else check(!program.value && !workspace.value.program)
    let candidate:Book
    if(parsed.curriculum){
      const track=reviewCopy(text).book.tracks.find(item=>item.goal==='DAILY_ENGLISH')
      check(track && track.count===90)
      candidate=clone(workspace.value.book)
      const code=(value:string)=>value.replace(/^local\.en\./,'lab.practice.')
      for(const group of candidate.chapters) {
        const updates=track.chapters.find(item=>item.level===group.level)
        check(updates)
        const originals=new Map(group.lessons.map(item=>[item.contentCode,item]))
        group.lessons=updates.units.map(item=>{
          const original=originals.get(code(item.id))
          check(original && item.words.length===5 && item.words.every((w,i)=>w.headword===original.words[i]?.headword))
          const words=original.words.map((entry,i)=>{
            const candidate=item.words[i]
            const evidence=candidate?.questions[0]?.evidence
            check(candidate && evidence)
            return {...entry,
              collocations:entry.collocations.length?entry.collocations:[candidate.phrase+' · '+candidate.translation],
              examples:entry.examples.length?entry.examples:[evidence.text]}
          })
          return {...original,words,title:item.title,goal:item.goal,prerequisites:item.prerequisites.map(code)}
        })
      }
    } else { check(parsed.book && Object.keys(parsed).length===(parsed.program?2:1)); candidate=parsed.book }
    valid(candidate,workspace.value.book)
    book.value=candidate
    program.value=parsed.program
    feedback.value='staged'
    ci.value=ui.value=wi.value=0
  } catch { feedback.value='invalid' }
  finally { busy.value=false }
}
async function refresh(version?:number) {
  if(!alive() || busy.value || (!pending.value && !await confirmDiscard(dirty.value))) return
  busy.value=true
  feedback.value=undefined
  try {
    if(pending.value) {
      const {body,key}=pending.value
      const result=await adminClient.request<{data:LocalOutlineReceipt}>(path,{method:'POST',body,headers:{'Idempotency-Key':key},handleForbiddenLocally:true})
      if(!alive()) return
      check(result.data.revision===body.expectedRevision+1 && result.data.version>0)
      version=result.data.version
      pending.value=undefined
      feedback.value='saved'
    }
    const {data}=await adminClient.request<{data:LocalOutlineWorkspace}>(path+(version===undefined?'':'?version='+version),{handleForbiddenLocally:true})
    if(!alive()) return
    const next=clone(data.book)
    valid(next,data.book)
    const available=sourceIndex(data.programSources??[])
    if(data.program)check(!programIssue(data.program,available))
    workspace.value=data
    book.value=next
    sources.value=available
    program.value=data.program?clone(data.program):undefined
  } catch(reason) {
    const problem=outlineFailure(reason)
    feedback.value=problem
    if(problem!=='unavailable') pending.value=undefined
    if(problem==='denied'||problem==='missing') {
      book.value=undefined; workspace.value=undefined;program.value=undefined;sources.value=new Map()
    }
  } finally { busy.value=false }
}
async function command(action:Action) {
  if(!actions.value.includes(action) || !workspace.value || !book.value) return
  const {selected:version,revision:expectedRevision}=workspace.value
  const body:LocalOutlineCommand={action,version,expectedRevision}
  if(action==='SAVE') {
    try { valid(book.value,workspace.value.book) } catch { feedback.value='invalid';return }
    body.book=JSON.parse(JSON.stringify(book.value)) as LocalOutlineBook
    if(program.value)body.program=JSON.parse(JSON.stringify(program.value)) as LocalOutlineProgram
    else if(workspace.value.program){feedback.value='invalid';return}
  } else {
    try { await ElMessageBox.confirm(copy.value.action[action]+' · '+version,copy.value.title,
      {confirmButtonText:copy.value.confirm,cancelButtonText:copy.value.cancel,type:'warning'}) } catch {return}
  }
  if(!alive() || !actions.value.includes(action)) return
  pending.value={body,key:crypto.randomUUID()}
  await refresh()
}
onMounted(()=>refresh())
onBeforeUnmount(()=>{ closed=true;book.value=workspace.value=pending.value=program.value=undefined;sources.value=new Map() })
</script>

<template>
  <section class="view-stack course-outline" data-outline-admin>
    <el-space wrap>
      <h2>{{ copy.title }}</h2><el-tag type="warning">{{ copy.lab }}</el-tag>
      <el-button :loading="busy" data-outline-refresh @click="refresh()">{{ pending ? copy.retry : copy.refresh }}</el-button>
    </el-space>
    <el-alert :title="copy.source" type="info" :closable="false" />
    <el-alert v-if="feedback" :title="copy[feedback]" :type="feedback==='staged'||feedback==='saved'?'success':'warning'" :closable="false" data-outline-result />
    <el-skeleton v-if="busy && !book" :rows="5" animated />
    <template v-if="workspace && book && chapter && unit && word">
      <el-space wrap>
        <span>{{ copy.active }} · {{ workspace.active }} / {{ copy.latest }} · {{ workspace.latest }}</span>
        <el-select :model-value="workspace.selected" :disabled="locked" :aria-label="copy.selected" class="select-version" data-outline-version @change="refresh">
          <el-option :value="0" :label="copy.draft" />
          <el-option v-for="item in workspace.versions" :key="item.version" :value="item.version"
            :data-outline-version-option="item.version" :label="copy.version+' '+item.version+' · '+copy.state[item.status]" />
        </el-select>
        <el-tag v-if="dirty" type="warning">{{ copy.newer }}</el-tag>
        <el-button v-for="action in actions" :key="action" :data-outline-command="action" :type="action==='REJECT'||action==='WITHDRAW'?'warning':'primary'" @click="command(action)">{{ copy.action[action] }}</el-button>
        <el-button :disabled="locked" data-outline-export @click="exportCopy">{{ copy.saveJson }}</el-button>
        <el-button v-if="editable" data-outline-import @click="file?.click()">{{ copy.upload }}</el-button>
        <input ref="file" type="file" hidden accept=".json,application/json" @change="importCopy" />
      </el-space>
      <el-card shadow="never">
      <LocalProgramEditor v-if="sources.size" v-model="program" :book="workspace.book" :sources="sources" :editable="editable"/>
      <h3 v-if="program">{{ programText(authLocale).old }}</h3>
      <el-form label-position="top" class="outline-grid">
          <el-form-item :label="copy.heading"><el-input v-model="book.title" maxlength="160" :disabled="!editable" data-outline-title /></el-form-item>
          <el-form-item :label="copy.chapters"><el-select v-model="ci"><el-option v-for="(group,i) in book.chapters" :key="group.level" :label="group.level" :value="i" /></el-select></el-form-item>
          <el-form-item :label="copy.chapter"><el-input v-model="chapter.label" maxlength="140" :disabled="!editable" /></el-form-item>
          <el-form-item :label="copy.unit"><el-select v-model="ui" data-outline-unit><el-option v-for="(entry,i) in chapter.lessons" :key="entry.contentCode" :value="i" :label="(i+1)+' · '+entry.title" /></el-select></el-form-item>
          <el-form-item :label="copy.unitName"><el-input v-model="unit.title" maxlength="160" :disabled="!editable" /></el-form-item>
          <el-form-item :label="copy.goal"><el-input v-model="unit.goal" maxlength="360" :disabled="!editable" /></el-form-item>
          <el-form-item :label="copy.order">
            <el-space wrap><el-input-number v-model="position" :min="1" :max="30" :disabled="!editable" /><el-button :disabled="!editable" @click="move">{{ copy.move }}</el-button></el-space>
          </el-form-item>
          <el-form-item :label="copy.needs"><el-select multiple v-model="unit.prerequisites" :multiple-limit="12" :disabled="!editable" :placeholder="copy.optional"><el-option v-for="item in prior" :key="item.contentCode" :value="item.contentCode" :label="item.title" /></el-select></el-form-item>
        </el-form>
      </el-card>
      <el-card shadow="never">
        <template #header><strong>{{ copy.words }}</strong></template>
        <el-radio-group v-model="wi"><el-radio-button v-for="(entry,i) in unit.words" :key="entry.headword" :value="i">{{ entry.headword }}</el-radio-button></el-radio-group>
        <p>{{ copy.lexical }}</p>
        <el-form label-position="top" class="outline-grid">
          <el-form-item v-for="name in localWordFields" :key="word.headword+name" :label="copy.field[name]+' · '+word[name].length+'/'+(name==='examples'?3:6)" :error="inlineError(name)">
            <el-input type="textarea" :rows="3" :disabled="!editable" :data-outline-field="name"
              v-model="lexicalInputs[name]" @input="(value:string)=>setWords(name,value)" />
          </el-form-item>
        </el-form>
      </el-card>
      <el-card shadow="never">
        <template #header><strong>{{ copy.skills }} · {{ copy.binding }} {{ unit.sourceVersion }}</strong></template>
        <div v-for="item in unit.skills" :key="item.itemCode" class="outline-row">
          <strong>{{ item.label }}</strong>
          <span>{{ copy.variants }} · {{ item.questionIds.join(' / ') }}</span>
          <span v-if="item.evidenceBlocks.length">{{ copy.evidence }} · {{ item.evidenceBlocks.join(' / ') }}</span>
        </div>
      </el-card>
    </template>
  </section>
</template>

<style scoped>
.course-outline,.outline-grid>* { min-width:0; overflow-wrap:anywhere; }
.outline-grid,.outline-row { display:grid; gap:var(--el-font-size-base); grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr)); }
.outline-row { padding-block:var(--el-font-size-small); }
.outline-row+.outline-row { border-top:1px solid var(--el-border-color-light); }
.select-version { width:14rem; max-width:100%; }
</style>
