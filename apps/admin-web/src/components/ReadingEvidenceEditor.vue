<script setup lang="ts">
import { computed } from 'vue'
import { ui } from '../platform/experience'

const props = defineProps<{ source: string; disabled: boolean }>()
const emit = defineEmits<{ update: [value: string] }>()
type Row = Record<string, unknown>
const record = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)

const draft = computed(() => {
  let raw: unknown
  try { raw = JSON.parse(props.source) } catch { return null }
  if (!record(raw) || !record(raw.readingArticle) || !Array.isArray(raw.readingArticle.blocks)
    || !Array.isArray(raw.gradableQuestions) || raw.gradableQuestions.length === 0) return null
  const blocks: unknown[] = raw.readingArticle.blocks
  const questions: unknown[] = raw.gradableQuestions
  if (!questions.every(record) || !blocks.every(record)) return null
  return { raw, questions, blocks: blocks.map((block, i) => ({
    id: 'block-' + (i + 1), label: (i + 1) + ' · ' + String(block.text ?? '').slice(0, 60),
  })) }
})
function select(index: number, value: unknown) {
  const current = draft.value
  if (props.disabled || !current || !current.questions[index]) return
  const question = { ...current.questions[index] }
  if (!value) delete question.evidenceBlockId
  else if (current.blocks.some(b => b.id === value)) question.evidenceBlockId = value
  else return
  const gradableQuestions = current.questions.map((q, i) => i === index ? question : q)
  emit('update', JSON.stringify({ ...current.raw, gradableQuestions }, null, 2))
}
</script>

<template>
  <section v-if="draft" :aria-label="ui('readingEvidence.title')">
    <h3>{{ ui('readingEvidence.title') }}</h3>
    <el-form-item v-for="(question, index) in draft.questions" :key="index"
      :label="(index + 1) + '. ' + String(question.stem ?? '')">
      <el-select clearable filterable :disabled="disabled"
        :model-value="String(question.evidenceBlockId ?? '')"
        :placeholder="ui('readingEvidence.none')" @change="select(index, $event)">
        <el-option v-for="block in draft.blocks" :key="block.id" :value="block.id" :label="block.label" />
      </el-select>
    </el-form-item>
  </section>
</template>
