<script setup lang="ts">
import { computed } from 'vue'
import { authLocale } from '../auth/i18n'
import { editorialItems } from '../../../../packages/i18n/src/editorial-items'
import type { ContentItemRow } from '../api/content-items'
import { itemKinds,formats,levels,allowedVariants,variantCode,evidenceBlocks,selectPassage,
  setFormat,removeOption,isQuestion,type ItemDraft,type Kind,type Format } from '../domain/editorial-item'

const props=defineProps<{fresh:boolean;itemId?:string;rows:readonly ContentItemRow[];locked:boolean}>()
const emit=defineEmits<{kind:[Kind]}>()
const draft=defineModel<ItemDraft>({required:true})
const t=computed(()=>editorialItems(authLocale.value))
const quiz=computed(()=>isQuestion(draft.value.kind))
const variants=computed(()=>allowedVariants(draft.value,props.rows,props.itemId))
const passages=computed(()=>props.rows.filter(p=>p.kind==='PASSAGE' && p.availability!=='ARCHIVED' && Array.isArray(p.fields.paragraphs)))
const blocks=computed(()=>evidenceBlocks(draft.value,props.rows))
function bindPassage(id:string) {selectPassage(draft.value,passages.value.find(p=>p.itemId===id))}
function setLines(field:'wordBank'|'acceptedAnswers',value:string) {draft.value[field]=value?value.split(/\r?\n/):[]}
function addParagraph(){draft.value.paragraphs.push('');draft.value.translations.push('')}
function removeParagraph(index:number){draft.value.paragraphs.splice(index,1);draft.value.translations.splice(index,1)}
</script>
<template>
  <el-form label-position="top" :disabled="locked" class="editorial-form">
    <div class="pair">
      <el-form-item :label="t.type">
        <el-select data-item-kind :model-value="draft.kind" :disabled="!fresh" @change="(v:Kind)=>emit('kind',v)">
          <el-option v-for="id in itemKinds" :key="id" :value="id" :label="t.kind[id]" :data-item-kind-option="id"/>
        </el-select>
      </el-form-item>
      <el-form-item v-if="quiz" :label="t.format">
        <el-select data-item-format :model-value="draft.questionType" @change="(v:Format)=>setFormat(draft,v)">
          <el-option v-for="id in formats" :key="id" :value="id" :label="t.formats[id]" :data-item-format-option="id"/>
        </el-select>
      </el-form-item>
    </div>
    <el-form-item :label="t.stem">
      <el-input v-model="draft.stem" data-item-stem type="textarea" maxlength="2048" :autosize="{minRows:2,maxRows:6}" />
    </el-form-item>
    <template v-if="quiz && draft.questionType==='CHOICE'">
      <fieldset class="answers">
        <legend>{{ t.options }} · {{ t.answer }}</legend>
        <div class="option" v-for="(_,i) in draft.options" :key="i">
          <el-radio v-model="draft.answerIndex" :value="i" :data-item-correct="i" :aria-label="t.answer+' '+(i+1)">{{ String.fromCharCode(65+i) }}</el-radio>
          <el-input v-model="draft.options[i]" :aria-label="t.options+' '+(i+1)" :data-item-choice="i" maxlength="1024"/>
          <el-button text :disabled="draft.options.length<=2" @click="removeOption(draft,i)">{{ t.remove }}</el-button>
        </div>
        <el-button data-item-add :disabled="draft.options.length>=8" @click="draft.options.push('')">{{ t.add }}</el-button>
      </fieldset>
    </template>
    <el-form-item v-else-if="quiz && draft.questionType==='REORDER'" :label="t.words">
      <el-input type="textarea" data-item-blocks :model-value="draft.wordBank.join('\n')" :placeholder="t.wordHint"
        :autosize="{minRows:3,maxRows:8}" @update:model-value="(v:string)=>setLines('wordBank',v)" />
    </el-form-item>
    <el-form-item v-else-if="quiz || draft.kind==='DICTATION'" :label="t.reference">
      <el-input type="textarea" data-item-answers :model-value="draft.acceptedAnswers.join('\n')" :placeholder="t.referenceHint"
        @update:model-value="(v:string)=>setLines('acceptedAnswers',v)"/>
    </el-form-item>
    <el-form-item v-if="draft.kind==='EXAMPLE'" :label="t.translation"><el-input v-model="draft.translation" data-item-translation type="textarea"/></el-form-item>
    <template v-if="draft.kind==='GRAMMAR_POINT'">
      <el-form-item v-for="key in (['rule','commonError','example','counterExample'] as const)" :key="key" :label="t[key]">
        <el-input v-model="draft[key]" :data-item-grammar="key" type="textarea" maxlength="4096" />
      </el-form-item>
    </template>
    <fieldset v-if="draft.kind==='PASSAGE'" class="answers">
      <legend>{{ t.paragraphs }}</legend>
      <div v-for="(_,i) in draft.paragraphs" :key="i">
        <div class="pair">
          <el-form-item :label="t.paragraph+' '+(i+1)"><el-input :data-item-paragraph="i" v-model="draft.paragraphs[i]" type="textarea" maxlength="4096"/></el-form-item>
          <el-form-item :label="t.translation+' '+(i+1)"><el-input :data-item-translated="i" v-model="draft.translations[i]" type="textarea" maxlength="4096"/></el-form-item>
        </div>
        <el-button text @click="removeParagraph(i)">{{ t.remove }}</el-button>
      </div>
      <el-button data-item-add-paragraph :disabled="draft.paragraphs.length>=100" @click="addParagraph">{{ t.addParagraph }}</el-button>
    </fieldset>
    <template v-if="['DICTATION','SHADOWING'].includes(draft.kind)">
      <el-form-item v-if="draft.kind==='SHADOWING'" :label="t.promptText"><el-input v-model="draft.promptText" type="textarea" data-item-prompt /></el-form-item>
      <el-form-item :label="t.mediaAssetId"><el-input v-model.trim="draft.mediaAssetId" maxlength="128" data-item-media />
        <div class="help">{{ t.mediaHint }}</div>
      </el-form-item>
    </template>
    <div class="pair">
      <el-form-item :label="t.level">
        <el-select v-model="draft.cefr" data-item-level clearable :placeholder="t.select">
          <el-option v-for="level in levels" :key="level" :value="level" :label="level" :data-item-level-option="level"/>
        </el-select>
      </el-form-item>
      <el-form-item :label="t.difficulty">
        <el-select v-model="draft.difficulty" clearable :value-on-clear="null" data-item-difficulty :placeholder="t.select">
          <el-option v-for="v in 5" :key="v" :value="v" :data-item-difficulty-option="v" :label="String(v)"/>
        </el-select>
      </el-form-item>
      <el-form-item :label="t.skill"><el-input v-model="draft.skill" maxlength="120" data-item-skill /></el-form-item>
      <el-form-item :label="t.authoringId">
        <el-input v-model.trim="draft.authoringId" maxlength="128" data-item-authoring :placeholder="t.authorHint" />
      </el-form-item>
      <el-form-item :label="t.explanation"><el-input v-model="draft.explanation" data-item-explanation type="textarea" maxlength="4096"/></el-form-item>
      <el-form-item :label="t.explanationEn"><el-input v-model="draft.explanationEn" data-item-explanation-en type="textarea" maxlength="4096"/></el-form-item>
    </div>
    <el-form-item :label="t.tags">
      <el-select v-model="draft.tags" multiple clearable filterable allow-create default-first-option :multiple-limit="20" :placeholder="t.tagHint"/>
    </el-form-item>
    <template v-if="quiz">
      <el-form-item :label="t.variants">
        <el-select v-model="draft.variantIds" data-item-variants multiple clearable filterable :multiple-limit="20" :placeholder="t.select">
          <el-option v-for="row in variants" :key="row.itemId" :value="variantCode(row)" :label="row.stem" :data-item-variant-option="row.itemId"/>
        </el-select>
        <div class="help">{{ t.variantsHint }}</div>
      </el-form-item>
      <div class="pair">
        <el-form-item :label="t.passage">
          <el-select data-item-passage :model-value="draft.passageId" clearable filterable :placeholder="t.select" @change="bindPassage">
            <el-option v-for="p in passages" :key="p.itemId" :value="p.itemId" :label="p.stem" :data-item-passage-option="p.itemId"/>
          </el-select>
        </el-form-item>
        <el-form-item :label="t.evidence">
          <el-select data-item-evidence v-model="draft.evidenceBlockId" :disabled="!blocks.length" :placeholder="t.select">
            <el-option v-for="(p,i) in blocks" :key="i" :value="'block-'+(i+1)" :label="(i+1)+' · '+p.slice(0,100)" :data-item-evidence-option="i"/>
          </el-select>
        </el-form-item>
      </div>
    </template>
  </el-form>
</template>
<style scoped>
.editorial-form {min-width:0}
.pair {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:0 var(--v2-space-3,12px)}
.option {display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:var(--v2-space-2,8px);margin-bottom:var(--v2-space-2,8px)}
.option :deep(.el-radio){margin-right:0}
.answers{min-width:0;padding:var(--v2-space-3,12px);border:1px solid var(--el-border-color);border-radius:var(--el-border-radius-base);margin:0 0 var(--v2-space-4,16px)}
.help{color:var(--el-text-color-regular);font-size:var(--el-font-size-small);line-height:1.6;margin-top:var(--v2-space-1,4px)}
.editorial-form :deep(.el-form-item__content){min-width:0}
</style>
