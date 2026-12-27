<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { B13MetricProjection } from '../../../../packages/contracts/generated/openapi'
import { localMetricsCopy } from '@englishflow/i18n/local-metrics'
import { adminClient } from '../api/client'
import { authLocale } from '../auth/i18n'

const t = computed(() => localMetricsCopy(authLocale.value))
const sample = ref(false), busy = ref(false), error = ref<'login'|'denied'|'error'>()
const day = (ms:number) => new Date(ms + 8*3600000).toISOString().slice(0,10)
const today = day(Date.now())
type Row = { day:string; status:'closed'|'partial'|'simulated'; values:Record<string,number> }
const rows = shallowRef<Row[]>([])
const captured = ref('')
const peak = computed(() => Math.max(1,...rows.value.map(row => row.values.active)))
const codes = ['active','opened','completed_opened','timed','study_ms','returning_d1','returning_d7']
let generation = 0
function ratio(row:Row,n:string,d:string) {
  if (row.status !== 'closed' || !row.values[d] || row.values[n] === undefined) return '—'
  return (100*row.values[n]/row.values[d]).toLocaleString(authLocale.value,{ maximumFractionDigits:1 }) + '%'
}
async function load(simulated = sample.value) {
  const epoch=++generation
  busy.value=true
  sample.value=simulated
  error.value=undefined
  rows.value=[]
  captured.value=''
  try {
    const query = new URLSearchParams({metricVersion:'local.activity.v1'})
    if (simulated) {
      query.set('from',today)
      query.set('to',day(Date.now()+89*86400000))
    }
    const result=await adminClient.request<{data:readonly B13MetricProjection[]}>('/admin/ops/metrics?'+query, {handleForbiddenLocally:true})
    if (epoch!==generation) return
    if (!Array.isArray(result?.data)) throw new Error('Invalid metrics')
    const days=new Map<string,Row>()
    let cutoff=''
    for (const item of result.data) {
      if (item?.metricVersion!=='local.activity.v1' || item.state!=='READY' || !Number.isSafeInteger(item.value)
        || item.value<0 || typeof item.metricCode!=='string' || !item.metricCode.startsWith('local.activity.')
        || (cutoff && cutoff!==item.generatedAt)) throw new Error('Invalid sample')
      cutoff=item.generatedAt
      const date=day(Date.parse(item.periodStart)), current=day(Date.parse(cutoff))
      const code=item.metricCode.slice('local.activity.'.length)
      const row:Row=days.get(date) ?? {day:date,status:date===current?'partial':date>current?'simulated':'closed',values:{}}
      if (!codes.includes(code) || Object.hasOwn(row.values,code)) throw new Error('Unexpected count')
      row.values[code]=item.value
      days.set(date,row)
    }
    const values=[...days.values()].sort((a,b)=>a.day.localeCompare(b.day))
    if (values.some(row=>codes.slice(0,4).some(code=>row.values[code]===undefined)
      || row.values.opened<row.values.completed_opened || row.values.active<row.values.timed))
      throw new Error('Incomplete metrics')
    if (cutoff) captured.value=new Date(cutoff).toLocaleString(authLocale.value,{ timeZone:'Asia/Shanghai' })
    rows.value=values
  } catch (e) {
    if (epoch!==generation) return
    const status=e && typeof e==='object' && 'status' in e ? e.status : 0
    error.value=status===401?'login':status===403?'denied':'error'
  } finally { if (epoch===generation) busy.value=false }
}
onMounted(() => load())
onBeforeUnmount(() => { generation++ })
</script>

<template>
  <section class="metrics" data-local-metrics :aria-busy="busy">
    <header><h1>{{ t.heading }}</h1><p>{{ t.description }}</p></header>
    <div class="buttons">
      <el-button :type="!sample?'primary':'default'" :disabled="busy" data-metric-recent @click="load(false)">{{ t.recent }}</el-button>
      <el-button :type="sample?'primary':'default'" :disabled="busy" data-metric-sample @click="load(true)">{{ t.sample }}</el-button>
      <el-button :disabled="busy" @click="load()">{{ t.reload }}</el-button>
    </div>
    <p v-if="busy" role="status">{{ t.load }}</p>
    <p v-else-if="error" role="alert">{{ t[error] }}</p>
    <el-empty v-else-if="!rows.length" :description="t.empty" />
    <template v-else>
      <p>{{ t.snapshot }} · {{ captured }}</p>
      <div class="scroll" tabindex="0" :aria-label="t.heading">
        <table>
          <thead><tr><th v-for="label in [t.day,t.basis,t.active,t.opened,t.completed,t.rate,t.timed,t.time,'D+1','D+7']" :key="label">{{ label }}</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.day" :data-study-day="row.day" :data-period="row.status">
              <th scope="row">{{ row.day }}</th><td>{{ t[row.status] }}</td>
              <td><progress :value="row.values.active" :max="peak" :aria-label="t.active" /> {{ row.values.active }}</td>
              <td>{{ row.values.opened }}</td><td>{{ row.values.completed_opened }}</td>
              <td>{{ ratio(row,'completed_opened','opened') }}</td><td>{{ row.values.timed }}</td>
              <td>{{ row.values.study_ms === undefined ? '—' : row.values.study_ms / 1000 + ' ' + t.unit }}</td>
              <td>{{ ratio(row,'returning_d1','active') }}</td><td>{{ ratio(row,'returning_d7','active') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <footer><p>{{ t.explanation }}</p><p>{{ t.missing }}</p></footer>
  </section>
</template>

<style scoped>
.metrics { display:grid; gap:var(--v2-space-4); min-width:0; grid-template-columns:minmax(0,1fr); color:var(--v2-ink); line-height:1.6 }
.metrics h1 { margin:0; font-size:var(--v2-text-xl) }
.metrics p { margin:0; color:var(--v2-mut); font-size:var(--v2-text-sm) }
.buttons { display:flex; flex-wrap:wrap; gap:var(--v2-space-2) }
.buttons :deep(button) { margin:0 }
.scroll { overflow:auto; max-height:58vh; border:1px solid var(--v2-line); border-radius:var(--v2-radius-md) }
table { width:100%; border-spacing:0; background:var(--v2-card); font-variant-numeric:tabular-nums; font-size:var(--v2-text-sm); white-space:nowrap }
th,td { padding:var(--v2-space-3); text-align:right; border-bottom:1px solid var(--v2-line) }
th:first-child { text-align:left }
thead th { position:sticky; top:0; background:var(--v2-soft); z-index:1 }
progress { accent-color:var(--v2-brand); width:4rem; height:var(--v2-space-2) }
@media (max-width: 62rem) {
  th,td { padding-inline:var(--v2-space-2) }
  progress { width:2.5rem }
}
</style>
