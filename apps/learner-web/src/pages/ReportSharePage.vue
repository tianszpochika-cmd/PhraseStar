<script setup lang="ts">
import PublicReportSummary from '../components/PublicReportSummary.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getGatewayBaseUrl } from '../platform/gateway'
import { useLearningUi } from '../platform/learning-ui'
import { reportSharePageCopy } from '../../../../packages/i18n/src/mobile-resources/report-share-page'

const route = useRoute()
const { locale } = useLearningUi()
const t = computed(() => reportSharePageCopy(locale.value === 'en-US'))
const status = ref<'LOADING' | 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'NOT_FOUND' | 'ERROR'>('LOADING')
const copy = computed(() => ({
  LOADING: t.value.loading,
  REVOKED: t.value.revokedTitle,
  EXPIRED: t.value.expiredTitle,
  NOT_FOUND: t.value.notFoundTitle,
  ERROR: t.value.errorTitle,
  ACTIVE: '',
})[status.value])
const publicReport = ref<Record<string, unknown> | null>(null)
const detail = computed(() => {
  if (status.value === 'REVOKED') return t.value.revokedBody
  if (status.value === 'EXPIRED') return t.value.expiredBody
  if (publicReport.value?.availability === 'PARTIAL') return t.value.partialNote
  return t.value.loadingTip2Body
})
let pending: AbortController | undefined

function clearReport(): void {
  pending?.abort()
  pending = undefined
  publicReport.value = null
  status.value = 'LOADING'
}

async function loadShare(): Promise<void> {
  clearReport()
  const refValue = route.params.ref
  if (typeof refValue !== 'string' || !/^[0-9a-f]{32}$/.test(refValue)) {
    status.value = 'NOT_FOUND'
    return
  }
  if (document.hidden) return
  const request = new AbortController()
  pending = request
  try {
    const response = await fetch(`${getGatewayBaseUrl()}/public/learning/report-shares/${refValue}`, {
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: request.signal,
    })
    if (pending !== request) return
    if (response.status === 404) {
      status.value = 'NOT_FOUND'
      return
    }
    if (!response.ok) { status.value = 'ERROR'; return }
    const payload = await response.json() as Record<string, unknown>
    if (pending !== request) return
    const body = payload && typeof payload.data === 'object' && payload.data !== null ? payload.data as Record<string, unknown> : payload
    if (body.status === 'REVOKED' || body.status === 'EXPIRED') status.value = body.status
    else if (body.status === 'ACTIVE') {
      publicReport.value = body
      status.value = 'ACTIVE'
    } else {
      status.value = 'ERROR'
    }
  } catch {
    if (pending === request) status.value = 'ERROR'
  } finally {
    if (pending === request) pending = undefined
  }
}
function visibilityChanged(): void {
  if (document.hidden) clearReport()
  else if (!pending) void loadShare()
}
function restored(event: PageTransitionEvent): void {
  if (event.persisted && !pending) void loadShare()
}
watch(() => route.params.ref, loadShare, { immediate: true })
onMounted(() => {
  document.addEventListener('visibilitychange', visibilityChanged)
  window.addEventListener('pagehide', clearReport)
  window.addEventListener('pageshow', restored)
})
onBeforeUnmount(() => {
  clearReport()
  document.removeEventListener('visibilitychange', visibilityChanged)
  window.removeEventListener('pagehide', clearReport)
  window.removeEventListener('pageshow', restored)
})
</script>

<template>
  <main class="share v2-page v2-page--reportshare" :data-share-status="status">
    <h1 class="v2-reportshare-title">{{ t.title }}</h1>
    <div class="v2-reportshare-body"><div class="v2-reportshare-main">
    <div class="v2-reportshare-card">
    <PublicReportSummary v-if="status==='ACTIVE'" :report="publicReport" />
    <p v-else data-period-copy class="v2-reportshare-copy" role="status">{{ copy }}</p>
    <button v-if="status === 'ERROR'" class="button button--secondary" type="button" data-share-retry @click="loadShare">{{ t.retry }}</button>
    <p class="v2-reportshare-note">{{ t.subtitle }}</p>
    </div>
    </div><aside class="v2-reportshare-rail" :aria-label="t.readOnly"><h2>{{ t.readOnly }}</h2><p>{{ detail }}</p></aside></div>
  </main>
</template>

<style scoped>
.share { display: grid; gap: 12px; max-width: 640px; margin: 32px auto; padding: 24px; }
h1 { margin: 0; font-size: 28px; }
p { margin: 0; line-height: 1.6; }
</style>

<style>
/* v2 ReportShare 页面级布局（无专属原型，用普通内容页卡片风格）。
 * 选择器全部以 .v2-page--reportshare 开头；颜色只用 --v2-* tokens，不写死色值以适配暗色。 */
.v2-page--reportshare{background:var(--v2-bg);color:var(--v2-ink);font-family:var(--v2-font);display:grid;gap:var(--v2-space-5);align-items:start}
.v2-page--reportshare .v2-reportshare-body{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:var(--v2-space-5);align-items:start;min-width:0}
.v2-page--reportshare .v2-reportshare-main{display:grid;gap:var(--v2-space-5);min-width:0;align-content:start}
.v2-page--reportshare .v2-reportshare-title{margin:0;font-size:var(--v2-text-xl);color:var(--v2-ink);line-height:1.35}
.v2-page--reportshare .v2-reportshare-card{background:var(--v2-card);border:1px solid var(--v2-line);border-radius:var(--v2-radius-lg);box-shadow:var(--v2-shadow);padding:var(--v2-space-6);min-width:0;display:grid;gap:var(--v2-space-4);align-content:start}
.v2-page--reportshare .v2-reportshare-copy{margin:0;color:var(--v2-ink);font-size:var(--v2-text-md);line-height:1.7}
.v2-page--reportshare .v2-reportshare-range{display:inline-flex;align-items:center;width:fit-content;max-width:100%;margin:0;padding:var(--v2-space-1) var(--v2-space-3);border-radius:var(--v2-radius-pill);background:var(--v2-soft);color:var(--v2-brand);font-size:var(--v2-text-xs);font-weight:700;line-height:1.6}
.v2-page--reportshare .v2-reportshare-suggestion{margin:0;padding:var(--v2-space-4);background:var(--v2-surface);border:1px solid var(--v2-line);border-radius:var(--v2-radius-md);color:var(--v2-ink);font-size:var(--v2-text-sm);line-height:1.7}
.v2-page--reportshare .v2-reportshare-note{margin:0;color:var(--v2-mut);font-size:var(--v2-text-sm);line-height:1.6}
.v2-page--reportshare .v2-reportshare-rail{background:var(--v2-card);border:1px solid var(--v2-line);border-radius:var(--v2-radius-lg);box-shadow:var(--v2-shadow);padding:var(--v2-space-6);min-width:0;position:sticky;top:var(--v2-space-6);display:grid;align-content:start;gap:var(--v2-space-3)}
.v2-page--reportshare .v2-reportshare-rail h2{margin:0;font-size:var(--v2-text-lg);color:var(--v2-ink)}
.v2-page--reportshare .v2-reportshare-rail ol{margin:0;padding-left:var(--v2-space-5);display:grid;gap:var(--v2-space-2);color:var(--v2-mut);font-size:var(--v2-text-sm);line-height:1.7}
@media(max-width:1190px){.v2-page--reportshare .v2-reportshare-body{grid-template-columns:minmax(0,1fr) 250px}}
@media(max-width:900px){.v2-page--reportshare .v2-reportshare-body{grid-template-columns:1fr}.v2-page--reportshare .v2-reportshare-rail{position:static}}
</style>
