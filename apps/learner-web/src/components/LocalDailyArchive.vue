<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { archivePanel, initialArchive } from '../../../../packages/domain/src/local-practice/archive'
import { archiveText } from '@englishflow/i18n/local-archive'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'

const ui = useLearningUi()
const t = computed(() => archiveText(ui.locale.value))
const state = reactive(initialArchive())
const expanded = ref(false)
const archive = archivePanel(state, (url,body,key) => body && key
  ? apiClient.post(url,body,{headers:{'Idempotency-Key':key}})
  : apiClient.get(url))
function open() { expanded.value = true; void archive.start() }
onBeforeUnmount(archive.dispose)
</script>

<template>
  <section class="r5-panel archive" data-local-archive>
    <div class="r5-controls">
      <h3>{{ t.title }}</h3>
      <button v-if="!expanded" class="r5-control alt" type="button" data-archive-open @click="open">{{ t.open }}</button>
    </div>
    <template v-if="expanded">
      <p v-if="state.month!==undefined">{{ t.month }} · {{ state.month }} {{ t.seconds }} · {{ t.monthInfo }}</p>
      <p v-if="state.monthly" data-month-summary>
        <strong>{{ t.thisMonth }} · {{ t[state.monthly.availability] }}</strong>
        {{ t.fresh }} {{ state.monthly.newItems ?? '—' }} · {{ t.reviews }} {{ state.monthly.reviewItems ?? '—' }} ·
        {{ t.accuracy }} {{ state.monthly.accuracy===null?'—':state.monthly.accuracy+'%' }}
      </p>
      <p>{{ t.help }}</p>
      <div v-if="state.limit" class="r5-controls">
        <button class="r5-control alt" :disabled="state.status==='loading'" @click="archive.change(-1)">{{ t.before }}</button>
        <input type="date" :value="state.date" :max="state.limit" :aria-label="t.title" :disabled="state.status==='loading'"
          @change="archive.select(($event.target as HTMLInputElement).value)" />
        <button class="r5-control alt" :disabled="state.status==='loading'||state.date>=state.limit" @click="archive.change(1)">{{ t.after }}</button>
        <button class="r5-control" data-archive-read :disabled="state.status==='loading'" @click="archive.read">{{ state.report?t.latest:t.check }}</button>
      </div>
      <p v-if="state.status!=='ready'" role="status">{{ t[state.status] }}</p>
      <div v-if="state.report" data-archive-report>
        <strong>{{ state.report.date }} · {{ t.status }} {{ state.report.reportVersion }}</strong>
        <p>{{ t.fresh }} {{ state.report.newItems }} · {{ t.reviews }} {{ state.report.reviewItems }} ·
          {{ t.accuracy }} {{ state.report.accuracy===null?'—':state.report.accuracy+'%' }}</p>
        <p>{{ t.duration }} · {{ state.report.activeMillis===null?t.noTime:state.report.activeMillis/1000+' '+t.seconds }}</p>
      </div>
      <div class="r5-controls">
        <button v-if="state.report?.previousVersion" class="r5-control alt" :disabled="state.status==='loading'" @click="archive.previous">{{ t.previous }}</button>
        <button v-if="state.status==='empty'||(state.status==='ready'&&state.report?.reportVersion===state.newest)"
          class="r5-control" data-archive-write @click="archive.write">{{ state.report?t.correct:t.seal }}</button>
        <button v-if="state.status==='error'||state.status==='conflict'" class="r5-control alt" @click="archive.retry">{{ t.retry }}</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.archive {display:grid;gap:var(--v2-space-3);padding:var(--v2-space-5);overflow-wrap:anywhere}
.archive .r5-controls {display:flex;align-items:center;gap:var(--v2-space-3);flex-wrap:wrap}
.archive input {background:var(--v2-card);color:inherit;border:1px solid var(--v2-line);font:inherit}
</style>
