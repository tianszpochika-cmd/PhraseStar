<script setup lang="ts">
import { computed,ref } from 'vue'
import { authLocale } from '../auth/i18n'
import { confirmDiscard, useUnsavedChanges } from '../platform/unsaved'
import { editorialItems } from '../../../../packages/i18n/src/editorial-items'
import { blankReading, compileReading, readingQuestion, readingIssue, removeBlock } from '../domain/editorial-reading'
import { levels, draftFor } from '../domain/editorial-item'
import EditorialTrial from './EditorialTrial.vue'
const props=defineProps<{code:string;source:string;disabled:boolean}>()
const emit=defineEmits<{apply:[string]}>()
const t=computed(()=>editorialItems(authLocale.value))
const set=ref(blankReading())
const open=ref(false)
const trial=ref(false)
const original=ref('')
const priorSource=ref('')
const baseCode=ref('')
const selected=ref(0)
const d=computed(()=>set.value.questions[selected.value])
const error=computed(()=>readingIssue(set.value,props.code.trim()))
const owned=computed(()=>!!priorSource.value && priorSource.value===props.source && baseCode.value===props.code)
const available=computed(()=>!props.disabled && (owned.value||/^\s*\{\s*\}\s*$/.test(props.source)))
const dirty=computed(()=>open.value && original.value!==JSON.stringify(set.value))
useUnsavedChanges(dirty)
const question=computed(()=>({...draftFor(),stem:d.value.stem,options:d.value.options,answerIndex:d.value.answerIndex,
  evidenceBlockId:'block-'+(d.value.block+1)}))
function begin(){
  if(!available.value)return
  if(!owned.value){
    set.value=blankReading()
    selected.value=0
    priorSource.value=''
  }
  original.value=JSON.stringify(set.value)
  baseCode.value=props.code
  trial.value=false
  open.value=true
}
async function leave(done?:()=>void){
  if(!await confirmDiscard(dirty.value))return
  set.value=JSON.parse(original.value)
  selected.value=0
  if(done)done()
  else open.value=false
}
function apply(){
  if(!available.value||error.value||props.code!==baseCode.value)return
  priorSource.value=JSON.stringify(compileReading(set.value,props.code.trim()),null,2)
  emit('apply',priorSource.value)
  open.value=false
}
function removeOption(i:number){
  if(d.value.options.length<3)return
  d.value.options.splice(i,1)
  if(i===d.value.answerIndex)d.value.answerIndex=-1
  else if(i<d.value.answerIndex)d.value.answerIndex--
}
</script>
<template>
  <el-button :disabled="!available" data-reading-builder @click="begin">{{ t.readingBuilder }}</el-button>
  <el-dialog v-model="open" append-to-body top="5vh" width="min(820px,96vw)" :title="t.readingBuilder"
    destroy-on-close :close-on-click-modal="false" :before-close="leave">
    <section class="compose" data-reading-editor>
      <p>{{ t.readingHint }}</p>
      <EditorialTrial v-if="trial" :draft="question" :passage="set.blocks.map(b=>b.text)" :disabled="!!error"/>
      <template v-else>
        <el-form label-position="top" :disabled="!available">
          <el-form-item :label="t.level"><el-select v-model="set.level">
            <el-option v-for="level in levels" :key="level" :value="level" :label="level"/>
          </el-select></el-form-item>
          <el-form-item :label="t.goal"><el-input data-reading-goal v-model="set.summary" maxlength="2048"/></el-form-item>
          <p>{{ t.changedQuestion }}</p>
          <div v-for="(block,i) in set.blocks" :key="i" class="pair">
            <el-form-item :label="t.paragraph+' '+(i+1)"><el-input v-model="block.text" :data-reading-text="i" type="textarea" maxlength="4096"/></el-form-item>
            <el-form-item :label="t.translation+' '+(i+1)"><el-input v-model="block.translation" :data-reading-translation="i" type="textarea" maxlength="4096"/></el-form-item>
            <el-button :disabled="set.blocks.length===1" @click="removeBlock(set,i)">{{ t.remove }}</el-button>
          </div>
          <el-button :disabled="set.blocks.length>=100" @click="set.blocks.push({text:'',translation:''})">{{ t.addParagraph }}</el-button>
          <el-divider />
          <el-space wrap>
            <el-button v-for="(q,i) in set.questions" :key="q.itemId" :type="selected===i?'primary':'default'" @click="selected=i">{{ i+1 }}</el-button>
            <el-button :disabled="set.questions.length>=100" @click="set.questions.push(readingQuestion());selected=set.questions.length-1">{{ t.addQuestion }}</el-button>
            <el-button :disabled="set.questions.length===1" @click="set.questions.splice(selected,1);selected=0">{{ t.remove }}</el-button>
          </el-space>
          <el-form-item :label="t.protectedLabel"><el-input v-model="d.stem" data-reading-stem type="textarea" maxlength="2048"/></el-form-item>
          <div v-for="(_,i) in d.options" :key="i" class="choice">
            <el-radio v-model="d.answerIndex" :value="i" :data-reading-correct="i">{{ String.fromCharCode(65+i) }}</el-radio>
            <el-input v-model="d.options[i]" :data-reading-option="i" :aria-label="t.options+' '+(i+1)" maxlength="512"/>
            <el-button :disabled="d.options.length<=2" text @click="removeOption(i)">{{ t.remove }}</el-button>
          </div>
          <el-button :disabled="d.options.length>=8" @click="d.options.push('')">{{ t.add }}</el-button>
          <el-form-item :label="t.evidence"><el-select :model-value="d.block<0?undefined:d.block" data-reading-evidence @change="(n:number)=>d.block=n">
            <el-option v-for="(block,i) in set.blocks" :key="i" :value="i" :label="(i+1)+' · '+block.text.slice(0,90)" :data-reading-block="i"/>
          </el-select></el-form-item>
        </el-form>
      </template>
      <el-alert v-if="error" type="warning" :closable="false" :title="t[error]"/>
    </section>
    <template #footer>
      <el-space wrap>
        <el-button @click="leave()">{{ t.cancel }}</el-button>
        <el-button data-reading-preview @click="trial=!trial">{{ trial?t.back:t.preview }}</el-button>
        <el-button type="primary" data-reading-apply :disabled="!available||!!error" @click="apply">{{ t.useReading }}</el-button>
      </el-space>
    </template>
  </el-dialog>
</template>
<style scoped>
.compose { max-height:66vh; overflow:auto; padding:var(--v2-space-2,8px); overflow-wrap:anywhere }
.compose p { margin-block:var(--v2-space-2,8px); line-height:1.6 }
.pair,.choice {display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr)); align-items:center;gap:var(--v2-space-2,8px);margin-bottom:var(--v2-space-2,8px)}
.choice {grid-template-columns:auto minmax(0,1fr) auto}
.choice :deep(.el-radio){margin:0}
</style>
