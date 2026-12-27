<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { archivePanel, initialArchive } from '../../../../packages/domain/src/local-practice/archive'
import { archiveText } from '@englishflow/i18n/local-archive'
import { b10UiLocale } from '../platform/b10-foundation'
import { mobileApiClient } from '../api/client'
import AppIcon from './AppIcon.vue'

const t = computed(() => archiveText(b10UiLocale.value))
const state = reactive(initialArchive())
const expanded = ref(false)
const archive = archivePanel(state, (url,body,key) => body && key
  ? mobileApiClient.request(url,{method:'POST',data:body,header:{'Idempotency-Key':key}})
  : mobileApiClient.request(url))
function open() { expanded.value = true; void archive.start() }
onBeforeUnmount(archive.dispose)
</script>

<template>
  <view class="archive" data-local-archive>
    <text class="title">{{ t.title }}</text>
    <button v-if="!expanded" type="button" data-archive-open @click="open">{{ t.open }}<AppIcon name="arrow" :size="18" /></button>
    <template v-else>
      <text v-if="state.month!==undefined">{{ t.month }} · {{ state.month }} {{ t.seconds }}</text>
      <view v-if="state.monthly" class="record" data-month-summary>
        <text>{{ t.thisMonth }} · {{ t[state.monthly.availability] }}</text>
        <text>{{ t.fresh }} {{ state.monthly.newItems ?? '—' }} · {{ t.reviews }} {{ state.monthly.reviewItems ?? '—' }} ·
          {{ t.accuracy }} {{ state.monthly.accuracy===null?'—':state.monthly.accuracy+'%' }}</text>
      </view>
      <text>{{ t.help }}</text>
      <view v-if="state.limit" class="row">
        <button :disabled="state.status==='loading'" @click="archive.change(-1)">{{ t.before }}</button>
        <text>{{ state.date }}</text>
        <button :disabled="state.status==='loading'||state.date>=state.limit" @click="archive.change(1)">{{ t.after }}</button>
      </view>
      <button v-if="state.limit" :disabled="state.status==='loading'" data-archive-read @click="archive.read">{{ state.report?t.latest:t.check }}</button>
      <text v-if="state.status!=='ready'" role="status">{{ t[state.status] }}</text>
      <view v-if="state.report" class="record" data-archive-report>
        <text>{{ state.report.date }} · {{ t.status }} {{ state.report.reportVersion }}</text>
        <text>{{ t.fresh }} {{ state.report.newItems }} · {{ t.reviews }} {{ state.report.reviewItems }} ·
          {{ t.accuracy }} {{ state.report.accuracy===null?'—':state.report.accuracy+'%' }}</text>
        <text>{{ t.duration }} · {{ state.report.activeMillis===null?t.noTime:state.report.activeMillis/1000+' '+t.seconds }}</text>
      </view>
      <button v-if="state.report?.previousVersion" :disabled="state.status==='loading'" @click="archive.previous">{{ t.previous }}</button>
      <button v-if="state.status==='empty'||(state.status==='ready'&&state.report?.reportVersion===state.newest)"
        data-archive-write @click="archive.write">{{ state.report?t.correct:t.seal }}<AppIcon name="arrow" :size="18" /></button>
      <button v-if="state.status==='error'||state.status==='conflict'" @click="archive.retry">{{ t.retry }}</button>
    </template>
  </view>
</template>

<style scoped>
.archive,.record {display:flex;flex-direction:column;gap:var(--v2-space-3);overflow-wrap:anywhere}
.archive {scroll-margin-block:calc(var(--v2-space-6) * 4 + env(safe-area-inset-bottom))}
.archive button {scroll-margin-block-end:calc(var(--v2-space-6) * 4 + env(safe-area-inset-bottom))}
.title {font-weight:700}
.archive button,.row {display:flex;align-items:center;justify-content:center;gap:var(--v2-space-2);flex-wrap:wrap}
.archive button {font:inherit;color:var(--v2-ink);background:var(--v2-soft);padding:var(--v2-space-3);margin:0}
.archive button[disabled] {opacity:.55}
</style>
