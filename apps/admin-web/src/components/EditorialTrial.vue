<script setup lang="ts">
import { computed,ref,watch } from 'vue'
import { authLocale } from '../auth/i18n'
import { editorialItems } from '../../../../packages/i18n/src/editorial-items'
import { isQuestion,trial,type ItemDraft } from '../domain/editorial-item'

const props=defineProps<{draft:ItemDraft;passage?:string[];disabled?:boolean}>()
const t=computed(()=>editorialItems(authLocale.value))
const choice=ref(-1)
const answer=ref('')
const blocks=ref<number[]>([])
const checked=ref<boolean|null>(null)
const choiceMode=computed(()=>props.draft.questionType==='CHOICE')
const ordering=computed(()=>props.draft.questionType==='REORDER')
const ready=computed(()=>!props.disabled && (choiceMode.value?choice.value>=0:ordering.value?
  blocks.value.length===props.draft.wordBank.length:!!answer.value.trim()))
const correct=computed(()=>choiceMode.value?props.draft.options[props.draft.answerIndex]:ordering.value?
  props.draft.wordBank.join(' '):props.draft.acceptedAnswers.join(' · '))
const shuffled=computed(()=>props.draft.wordBank.map((_,i)=>i).reverse())
const reset=()=>{checked.value=null;choice.value=-1;answer.value='';blocks.value=[]}
watch(()=>props.draft,reset,{deep:true})
function grade(){
  if(ready.value)checked.value=trial(props.draft,choiceMode.value?choice.value:ordering.value?blocks.value:answer.value)
}
</script>

<template>
  <section data-item-trial class="trial">
    <p class="hint">{{ t.previewHint }}</p>
    <p v-for="(paragraph,n) in passage" :key="n" :class="{ref:checked!==null&&draft.evidenceBlockId==='block-'+(n+1)}">{{ n+1 }} · {{ paragraph }}</p>
    <strong>{{ draft.stem || t.blank }}</strong>
    <template v-if="isQuestion(draft.kind)">
      <el-radio-group v-if="choiceMode" v-model="choice" :disabled="checked!==null" :aria-label="t.options">
        <el-radio v-for="(option,index) in draft.options" :data-trial-choice="index" :key="index" :value="index">
          {{ option || t.blank }}
        </el-radio>
      </el-radio-group>
      <template v-else-if="ordering">
        <el-space wrap>
          <el-button v-for="index in shuffled" :key="index" :data-trial-block="index"
            :disabled="blocks.includes(index)||checked!==null" @click="blocks.push(index)">{{ draft.wordBank[index] }}</el-button>
        </el-space>
        <p>{{ blocks.map(index=>draft.wordBank[index]).join(' ') }}</p>
      </template>
      <el-input v-else v-model="answer" data-trial-text :aria-label="t.reference" :disabled="checked!==null" />
      <el-space wrap>
        <el-button type="primary" data-trial-check :disabled="!ready||checked!==null" @click="grade">{{ t.check }}</el-button>
        <el-button data-trial-reset @click="reset">{{ t.reset }}</el-button>
      </el-space>
      <div v-if="checked!==null" role="status" data-trial-result>
        <strong>{{ checked?t.right:t.wrong }}</strong>
        <p>{{ t.correct }} · {{ correct }}</p>
        <p v-if="draft.explanation">{{ draft.explanation }}</p>
        <p v-if="draft.explanationEn">{{ draft.explanationEn }}</p>
        <p v-if="draft.evidenceBlockId">{{ t.evidence }} · {{ draft.evidenceBlockId }}</p>
      </div>
    </template>
    <template v-else-if="draft.kind==='PASSAGE'">
      <p v-for="(paragraph,i) in draft.paragraphs" :key="i">{{ paragraph }}<br>{{ draft.translations[i] }}</p>
    </template>
    <template v-else>
      <p v-for="(line,i) in [draft.translation,draft.rule,draft.example,draft.commonError,draft.counterExample,draft.promptText,draft.mediaAssetId].filter(Boolean)" :key="i">{{ line }}</p>
    </template>
  </section>
</template>

<style scoped>
.trial {display:grid;gap:var(--v2-space-3,12px);padding:var(--v2-space-4,16px);border:1px solid var(--el-border-color);border-radius:var(--el-border-radius-base);overflow-wrap:anywhere;line-height:1.6}
.trial :deep(.el-radio-group) {display:grid;gap:var(--v2-space-2,8px);justify-items:start;justify-content:stretch}
.trial :deep(.el-radio){white-space:normal;height:auto;min-height:32px}
.trial p{margin:0;white-space:pre-wrap}
.trial .hint{color:var(--el-text-color-secondary)}
.trial .ref{font-weight:700;border-inline-start:3px solid var(--el-color-primary);padding-inline-start:var(--v2-space-2,8px)}
</style>
