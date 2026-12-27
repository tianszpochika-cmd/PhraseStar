<script setup lang="ts">
import { computed, ref } from 'vue'
import { editorialReviewCopy } from '@englishflow/i18n/editorial-review'
import { authLocale } from '../auth/i18n'
import { editReviewCopy, type parseReview } from '../domain/local-curriculum'
import { useEditorGuard } from '../platform/editor-guard'

type Track = ReturnType<typeof parseReview>['tracks'][number]
const props = defineProps<{
  source: string
  track: Track
  chapter: Track['chapters'][number]
  index: number
}>()
const emit = defineEmits<{ edited: [copy: ReturnType<typeof editReviewCopy>, index: number] }>()
const copy = computed(() => editorialReviewCopy(authLocale.value).outline)
const current = computed(() => props.chapter.units[props.index])
const visible = ref(false)
const title = ref('')
const goal = ref('')
const position = ref(1)
const prerequisites = ref<string[]>([])
const issue = ref<'textError' | 'invalid' | 'size'>()
const close = useEditorGuard(visible, () => JSON.stringify([title.value,goal.value,position.value,prerequisites.value]),ref(false))
const choices = computed(() => props.track.chapters.flatMap(chapter => chapter.units)
  .filter(lesson => lesson.id !== current.value.id))
const dependencies = computed(() => current.value.prerequisites.map(id =>
  choices.value.find(lesson => lesson.id === id)?.title ?? id))

function open() {
  title.value = current.value.title
  goal.value = current.value.goal
  position.value = props.index + 1
  prerequisites.value = [...current.value.prerequisites]
  issue.value = undefined
  visible.value = true
}

function apply() {
  try {
    const updated = editReviewCopy(props.source, {
      track:props.track.goal, chapter:props.chapter.id, id:current.value.id, position:position.value,
      title:title.value, goal:goal.value, prerequisites:prerequisites.value,
    })
    visible.value = false
    emit('edited',updated,position.value - 1)
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    issue.value = code === 'INVALID_LESSON_TEXT' ? 'textError' : code === 'REVIEW_COPY_TOO_LARGE' ? 'size' : 'invalid'
  }
}
</script>

<template>
  <div class="outline-row">
    <el-button data-edit-course @click="open">{{ copy.open }}</el-button>
    <small>{{ copy.depends }} · {{ dependencies.length ? dependencies.join(' / ') : copy.none }}</small>
  </div>
  <el-dialog v-model="visible" :title="copy.open" :before-close="close" :close-on-click-modal="false"
    append-to-body destroy-on-close width="min(36rem,94vw)" top="6vh">
    <el-form label-position="top" data-course-edit class="outline-form" @submit.prevent="apply">
      <el-form-item :label="copy.title">
        <el-input v-model="title" data-course-title maxlength="255" :aria-label="copy.title" />
      </el-form-item>
      <el-form-item :label="copy.goal">
        <el-input v-model="goal" type="textarea" maxlength="512" :autosize="{minRows:2,maxRows:4}" :aria-label="copy.goal" />
      </el-form-item>
      <el-form-item :label="copy.position">
        <el-input-number v-model="position" :min="1" :max="chapter.units.length" :precision="0" :aria-label="copy.position" />
      </el-form-item>
      <el-form-item :label="copy.depends">
        <el-select v-model="prerequisites" data-course-dependencies multiple filterable clearable
          :aria-label="copy.depends" :placeholder="copy.none">
          <el-option v-for="lesson in choices" :key="lesson.id" :value="lesson.id"
            :label="lesson.level + ' · ' + lesson.title" />
        </el-select>
      </el-form-item>
      <el-alert v-if="issue" :title="copy[issue]" type="warning" :closable="false" show-icon />
      <small>{{ copy.hint }}</small>
    </el-form>
    <template #footer>
      <el-space wrap>
        <el-button @click="close()">{{ copy.cancel }}</el-button>
        <el-button type="primary" data-apply-course @click="apply">{{ copy.preview }}</el-button>
      </el-space>
    </template>
  </el-dialog>
</template>

<style scoped>
.outline-row { display:flex; align-items:center; flex-wrap:wrap; gap:var(--el-dialog-padding-primary); }
.outline-form { max-height:62vh; overflow:auto; padding:var(--el-component-size-small); overflow-wrap:anywhere; }
.outline-row small,.outline-form small { color:var(--el-text-color-regular); font-size:var(--el-font-size-small); }
</style>
