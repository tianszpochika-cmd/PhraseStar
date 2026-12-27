<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { editorialReviewCopy } from '@englishflow/i18n/editorial-review'
import { authLocale } from '../auth/i18n'
import type { ContentItemRow } from '../api/content-items'
import { ItemExportError, itemExport, downloadFile } from '../domain/local-course-export'

const props = defineProps<{rows: ContentItemRow[]; pack: string}>()
const copy = computed(() => editorialReviewCopy(authLocale.value).exportItems)
const visible = ref(false)
const offset = ref(1)
const limit = ref(100)
const issue = ref('')
const count = computed(() => Math.max(0, Math.min(limit.value, props.rows.length - offset.value + 1)))
watch([visible, () => props.rows], () => {
  offset.value = 1
  limit.value = 100
  issue.value = ''
})
watch([offset,limit], () => { issue.value = '' })

function save(format: 'json' | 'xlsx') {
  issue.value = ''
  try {
    if (!Number.isInteger(offset.value) || !Number.isInteger(count.value)
        || offset.value < 1 || count.value < 1) throw new ItemExportError('range')
    const end = offset.value + count.value - 1
    const bytes = itemExport(props.rows.slice(offset.value - 1, end), props.pack, format)
    downloadFile(bytes, format === 'json' ? 'application/json;charset=utf-8'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'practice-' + offset.value + '-' + end + '.' + format)
  } catch (error) {
    if (error instanceof ItemExportError) {
      const at = error.position ? copy.value.row + ' ' + (offset.value + error.position - 1) + ' · ' : ''
      issue.value = at + copy.value[error.issue]
    } else issue.value = copy.value.failed
  }
}
</script>

<template>
  <el-button data-course-export :disabled="!rows.length" @click="visible = true">{{ copy.open }}</el-button>
  <el-dialog v-model="visible" append-to-body destroy-on-close width="min(36rem,94vw)" :title="copy.open">
    <section class="export-items" data-course-export-dialog>
      <strong>{{ copy.loaded }} {{ rows.length }} · {{ pack }}</strong>
      <span>{{ copy.details }}</span>
      <el-space wrap>
        <label>{{ copy.start }}
          <el-input-number v-model="offset" :min="1" :max="rows.length" :precision="0" :aria-label="copy.start" />
        </label>
        <label>{{ copy.batch }}
          <el-input-number v-model="limit" :min="1" :max="100" :precision="0" :aria-label="copy.batch" />
        </label>
      </el-space>
      <strong role="status">{{ copy.selected }} {{ count }}</strong>
      <small>{{ copy.excelNote }}</small>
      <el-alert v-if="issue" :title="issue" type="warning" :closable="false" show-icon />
    </section>
    <template #footer>
      <el-space wrap>
        <el-button data-export-json :disabled="!count" @click="save('json')">{{ copy.json }}</el-button>
        <el-button type="primary" data-export-xlsx :disabled="!count" @click="save('xlsx')">{{ copy.xlsx }}</el-button>
      </el-space>
    </template>
  </el-dialog>
</template>

<style scoped>
.export-items, .export-items label { display:grid; gap:var(--el-dialog-padding-primary); overflow-wrap:anywhere; }
.export-items small { color:var(--el-text-color-regular); font-size:var(--el-font-size-small); }
</style>
