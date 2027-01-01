<script setup lang="ts">
import { notify, useNotice } from '../../platform/notice'
import SlideFx from '../../components/SlideFx.vue'
import SkeletonScreen from '../../components/SkeletonScreen.vue'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { onHide, onShow, onLoad } from '@dcloudio/uni-app'
import { journeyText, revisionText } from '@englishflow/i18n/r5'
import { interpolate } from '@englishflow/i18n'
import PageGestures from '../../components/PageGestures.vue'
import AppIcon from '../../components/AppIcon.vue'
import type { SpotName } from '../../theme/spots'
import StarSky from '../../components/StarSky.vue'
import StarArt from '../../components/StarArt.vue'
import StudyEntry from '../../components/StudyEntry.vue'
import { afterSlide, createSwipe, scrollPage } from '../../platform/touch'
import PublicReportSummary from '../../components/PublicReportSummary.vue'
import MobilePageHeader from '../../components/MobilePageHeader.vue'
import LearningPracticePanel from '../../components/b10/LearningPracticePanel.vue'
import { useMobileExperience, mobileT } from '../../platform/experience'
import { b10ThemeMode, b10UiLocale } from '../../platform/b10-foundation'
import { mobileI18n } from '../../platform/v2-foundation'
import { getUniRuntime, openUniPage } from '../../platform/uni-runtime'
import { ensureMobilePageAccess } from '../../auth/navigation'
import { useSessionStore } from '../../stores/session'
import { useB10LearningStore } from '../../stores/b10-learning'
import { b10LearningApi } from '../../api/b10'
import type { B10Mistake } from '../../domain/b10'
import { createClientId } from '../../platform/client-id'
import { availabilityKind, confirmedReportSharePeriodChanged, inclusivePeriod, maskRef, mistakeBookEmptyTitle, mistakeRepairAction, publicSharePageUrl, reportShareDate, reportSharePeriodToken, shareReceipt } from './report-page'

const { experienceStyle, experienceMotion } = useMobileExperience()
const session = useSessionStore()
// #ifdef H5
import { skillRepairPath } from '../../../../../packages/domain/src/local-practice/repair-link'
function openSkill(value:string) {
  const url=skillRepairPath('h5',value)
  if (url) uni.navigateTo({url})
}
const showSkillReport = ref(false)
const LocalGrammarDesk = import.meta.env.DEV && import.meta.env.VITE_LOCAL_GRAMMAR === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
  ? defineAsyncComponent(() => import('../../components/LocalGrammarDesk.vue')) : null
const LocalSkillProgress = import.meta.env.DEV && import.meta.env.VITE_LOCAL_PRACTICE === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
  ? defineAsyncComponent(() => import('../../components/LocalSkillProgress.vue')) : null
const LocalDailyArchive = import.meta.env.DEV && import.meta.env.VITE_LOCAL_STUDY_TIME === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
  ? defineAsyncComponent(() => import('../../components/LocalDailyArchive.vue')) : null
// #endif
const store = useB10LearningStore()
const PATH = '/pages/b10-report/b10-report'
const themeClass = computed(() => `b10-theme--${b10ThemeMode.value}`)
type View = 'mistakes' | 'daily' | 'weekly'
type PageState = 'loading' | 'content' | 'empty' | 'error' | 'offline' | 'permission'

const view = ref<View>('mistakes')
// #ifdef H5
function reportRoute(hash: string) {
  const [path, ...query] = hash.split('?')
  if (path !== '#' + PATH) return
  const params = new URLSearchParams(query.join('?'))
  const values = params.getAll('view')
  const flag = params.getAll('localPractice')
  const requested: View = values.length === 1 && (values[0] === 'daily' || values[0] === 'weekly')
    ? values[0] : 'mistakes'
  return { requested, optIn: flag.length === 1 && flag[0] === '1' }
}
// Recovery first clears in-memory identity, then confirms the owner. Keep
// only the public navigation intent, once, across that transition.
function initialReportIdentity(restored: boolean, subject: string | null) {
  let pending = !restored && !subject
  return (current: { status: string; verifiedSubject: string | null; learningConsentWithdrawn: boolean; deletionPending: boolean }, ready: boolean) => {
    const restoring = current.status === 'restoring' || current.status === 'refreshing'
    const keep = pending && !ready && !current.learningConsentWithdrawn && !current.deletionPending
      && (restoring || (current.status === 'authenticated' && !!current.verifiedSubject))
    pending = keep && !current.verifiedSubject
    return keep
  }
}
const preserveInitialTab = initialReportIdentity(session.restored,session.verifiedSubject)
function onReportRouteChange() {
  const route = reportRoute(window.location.hash)
  if (!route || !session.isLearningReady || session.learningConsentWithdrawn || session.deletionPending) return
  showSkillReport.value = route.optIn
  selectView(route.requested)
}
function stopReportRoute() {
  if (typeof window !== 'undefined') window.removeEventListener('hashchange', onReportRouteChange)
}
// #endif
const recap=ref<'reading-recap'|'recap'>()
if(typeof onLoad==='function')onLoad((params)=>{
  // #ifdef H5
  const route = typeof window !== 'undefined' ? reportRoute(window.location.hash) : undefined
  showSkillReport.value = route ? route.optIn : params?.localPractice==='1'
  // #endif
  if(params?.view==='daily' || params?.view==='weekly')view.value=params.view
  // #ifdef H5
  if (route) view.value = route.requested
  // #endif
  if(params?.from==='study' && (params.recap==='reading'||params.recap==='grammar'))
    recap.value=params.recap==='reading'?'reading-recap':'recap'
})
const initialized = ref(false)
const accessDenied = ref(false)
const retryingId = ref<number | null>(null)
const retryNotice = ref('')
const repairPracticeId = ref('')
const confirmedDigest=ref('')
const shareDecision = ref<'issue'|'revoke'|null>(null)
const shareCopy = computed(()=>journeyText(b10UiLocale.value))
function decideShare(){
  const next=shareDecision.value
  shareDecision.value=null
  if(next==='issue' && primaryAction.value==='share') void issueShare()
  else if(next==='revoke' && shareRef.value) void revokeShare()
}
const shareRef = ref('')
const shareBusy = ref(false)
const shareNote = ref('')
const shareError = ref('')
useNotice(() => shareNote.value, 'good')
useNotice(() => shareError.value)
useNotice(() => retryNotice.value, 'info')
interface ShareAttempt { key: string; kind: 'daily' | 'weekly'; token: string; date: string | null }
interface RevokeAttempt { ref: string; key: string }
let shareAttempt: ShareAttempt | null = null
let revokeAttempt: RevokeAttempt | null = null
let shareGeneration = 0
let pageGeneration = 0
let retryGeneration = 0

function reportT(key: string, values?: Record<string, unknown>): string {
  const message = mobileT(`reportPage.${key}`)
  return values ? interpolate(message, values) : message
}
function statusText(value: string): string {
  const key = `status.${value}`
  const label = mobileT(`reportPage.${key}`)
  return label === `reportPage.${key}` ? reportT('availability.unknown') : label
}
function closureText(mistake: B10Mistake): string {
  if (mistake.mistakeStatus === 'MASTERED') return statusText(mistake.mistakeStatus)
  return mistake.closureCopy || statusText(mistake.mistakeStatus)
}
function domainText(itemType: string | null | undefined): string {
  return itemType && ['GRAMMAR', 'VOCAB', 'READING', 'LISTENING'].includes(itemType) ? mobileT(`verifiedPractice.${itemType}`) : ''
}
const MISTAKE_SPOTS: Record<string, SpotName> = { GRAMMAR: 'grammar', VOCAB: 'word', READING: 'reading' }
function mistakeSpot(itemType: string | null | undefined): SpotName { return MISTAKE_SPOTS[itemType ?? ''] ?? 'mistakes' }
/** RULE_RETRY only repeats that the answer was wrong. */
function learnerReasons(mistake: B10Mistake): B10Mistake['reasonTrace'] {
  return mistake.reasonTrace.filter(reason => reason.code !== 'RULE_RETRY')
}
function masteryText(value: string): string {
  const key = `mastery.${value}`
  const label = mobileT(`reportPage.${key}`)
  return label === `reportPage.${key}` ? '' : label
}
function minutesText(value: number): string {
  return reportT('stats.minutes', { count: mobileI18n.formatNumber(Math.round(value)) })
}

const pageState = computed<PageState>(() => {
  if (!initialized.value) return 'loading'
  if (accessDenied.value) return 'permission'
  if (view.value === 'mistakes') {
    if (store.status === 'forbidden') return 'permission'
    if (store.status === 'loading' && retryingId.value !== null) return 'content'
    if (store.status === 'loading' || store.status === 'idle') return 'loading'
    if (store.status === 'error' || store.status === 'offline' || store.status === 'stale') return 'error'
    if (store.status === 'empty') return 'empty'
    return 'content'
  }
  if (store.reportStatus === 'forbidden') return 'permission'
  if (store.reportStatus === 'loading' || store.reportStatus === 'idle') return 'loading'
  if (store.reportStatus === 'error' || store.reportStatus === 'offline' || store.reportStatus === 'stale') return 'error'
  return store.report ? 'content' : 'empty'
})
const period = computed(() => store.report?.period ?? null)
const availability = computed(() => availabilityKind(period.value?.availability))
const reportTitle = computed(() => view.value === 'weekly' ? reportT('report.weeklyTitle') : reportT('report.dailyTitle'))
const periodText = computed(() => {
  const value = inclusivePeriod(period.value?.periodStart, period.value?.periodEndExclusive)
  if (!value) return ''
  const start = mobileI18n.formatDate(value.start, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const end = mobileI18n.formatDate(value.end, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return start === end ? start : reportT('period.range', { start, end })
})
const periodZone = computed(() => {
  const zone = period.value?.learningDayZone
  if (!zone) return ''
  return zone === 'Asia/Shanghai' ? reportT('period.zoneShanghai') : reportT('period.zone', { zone })
})
const availabilityLabel = computed(() => reportT(`availability.${availability.value.toLowerCase()}`))
const copyText = computed(() => period.value?.copy || reportT('report.copyUnavailable'))
const showStats = computed(() => (availability.value === 'READY' || availability.value === 'PARTIAL') && Boolean(period.value))
const newItemsText = computed(() => period.value?.newItems === null || period.value?.newItems === undefined ? reportT('stats.notAvailable') : mobileI18n.formatNumber(period.value.newItems))
const reviewItemsText = computed(() => period.value?.reviewItems === null || period.value?.reviewItems === undefined ? reportT('stats.notAvailable') : mobileI18n.formatNumber(period.value.reviewItems))
const durationText = computed(() => {
  const value = period.value
  if (!value || value.durationStatus !== 'COUNTED' || value.activeMillis === null || value.activeMillis === undefined) return ''
  return minutesText(value.activeMillis / 60000)
})
const durationNote = computed(() => {
  return durationText.value ? period.value?.durationCopy || reportT('duration.missing') : ''
})
const suggestionText = computed(() => period.value?.suggestion || '')
const isPartial = computed(() => availability.value === 'PARTIAL')
const showShare = computed(() => (availability.value === 'READY') && Boolean(period.value))
const shareMasked = computed(() => shareRef.value ? reportT('share.masked', { ref: maskRef(shareRef.value) }) : '')
// A native app has no page address of its own. The build names the H5 site that serves shared reports.
const publicOrigin = typeof window !== 'undefined' && window.location ? window.location.origin : import.meta.env.VITE_SHARE_PAGE_ORIGIN ?? ''
const sharePageUrl = computed(() => publicSharePageUrl(shareRef.value, publicOrigin))
const primaryAction = computed<null | 'login' | 'retry' | 'practice' | 'share' | 'copy'>(() => {
  if (pageState.value === 'loading') return null
  if (pageState.value === 'permission') return !session.isAuthenticated || !session.isLearningReady ? 'login' : 'retry'
  if (pageState.value === 'error' || pageState.value === 'offline') return 'retry'
  if (pageState.value === 'empty') return 'practice'
  if (view.value === 'mistakes') return 'practice'
  if (showShare.value && shareRef.value) return 'copy'
  if (showShare.value) return 'share'
  return 'practice'
})
const primaryLabel = computed(() => {
  if (shareBusy.value && primaryAction.value === 'share') return reportT('share.issueBusy')
  if (primaryAction.value === 'login') return reportT('actions.login')
  if (primaryAction.value === 'retry') return reportT('actions.retry')
  if (primaryAction.value === 'share') return reportT('share.issue')
  if (primaryAction.value === 'copy') return reportT('share.copy')
  return reportT('actions.practice')
})
const primaryDisabled = computed(() => shareBusy.value || retryingId.value !== null || (primaryAction.value === 'copy' && !sharePageUrl.value))

function clearShare(): void {
  shareGeneration += 1
  shareAttempt = null
  revokeAttempt = null
  shareRef.value = ''
  shareDecision.value=null
  shareNote.value = ''
  shareError.value = ''
  shareBusy.value = false
}
function retainShareForConfirmedPeriod(): void {
  if (!shareAttempt) return
  if (!confirmedReportSharePeriodChanged({
    boundToken: shareAttempt.token,
    status: store.reportStatus,
    kind: view.value,
    period: store.report?.period,
  })) return
  clearShare()
}
function ensureShareAttempt(kind: 'daily' | 'weekly', period: { periodStart?: unknown; periodEndExclusive?: unknown }): ShareAttempt | null {
  const token = reportSharePeriodToken(kind, period)
  if (!token) return null
  if (shareAttempt && shareAttempt.kind === kind && shareAttempt.token === token) return shareAttempt
  shareAttempt = { key: createClientId('mb016-report-share'), kind, token, date: reportShareDate(period.periodStart) }
  return shareAttempt
}
function pageCurrent(generation: number, revision: number): boolean {
  return generation === pageGeneration && revision === session.identityRevision
}
function loadCurrent(): void {
  const generation = ++pageGeneration
  const revision = session.identityRevision
  initialized.value = false
  const task = view.value === 'mistakes' ? store.loadMistakes() : store.loadReport(view.value)
  void task.finally(() => {
    if (!pageCurrent(generation, revision)) return
    retainShareForConfirmedPeriod()
    initialized.value = true
  })
}
async function showPage(): Promise<void> {
  const generation = ++pageGeneration
  initialized.value = false
  accessDenied.value = false
  try { await session.restore() } catch { /* session clears itself */ }
  if (generation !== pageGeneration) return
  if (!session.isAuthenticated || !session.isLearningReady) {
    clearShare()
    accessDenied.value = true
    initialized.value = true
    return
  }
  const revision = session.identityRevision
  if (!(await ensureMobilePageAccess(PATH))) {
    if (pageCurrent(generation, revision)) { clearShare(); accessDenied.value = true; initialized.value = true }
    return
  }
  if (!pageCurrent(generation, revision)) return
  try {
    await Promise.all([store.loadMistakes(), store.loadReport(view.value === 'weekly' ? 'weekly' : 'daily')])
  } finally {
    if (pageCurrent(generation, revision)) {
      retainShareForConfirmedPeriod()
      initialized.value = true
    }
  }
}
const VIEWS: View[] = ['mistakes', 'daily', 'weekly']
/** Swipe across the page to move between the three tabs. */
const swipes = computed(() => {
  if (shareDecision.value || repairPracticeId.value) return ''
  const at = VIEWS.indexOf(view.value)
  return `${VIEWS[at + 1] ? 'left ' : ''}${VIEWS[at - 1] ? 'right' : ''}`
})
const swipe = createSwipe(() => {
  const at = VIEWS.indexOf(view.value)
  const to = (way: string, next: View) => swipes.value.includes(way) ? afterSlide(() => selectView(next)) : undefined
  return { left: to('left', VIEWS[at + 1]), right: to('right', VIEWS[at - 1]) }
})
/** The question takes the place of the list. Closing it goes back to the same mistake. */
const repairing = computed(() => view.value === 'mistakes' && Boolean(repairPracticeId.value))
function closeRepair(): void {
  const selector = `#mistake-${repairPracticeId.value}`
  repairPracticeId.value = ''
  void nextTick(() => scrollPage({ selector }))
}
/** A question may be withdrawn between the list read and the learner opening it. */
const withoutRepair = ref<string[]>([])
watch(() => store.mistakes, () => { withoutRepair.value = [] })
const mistakeRows = computed(() => {
  const unavailable = new Set(withoutRepair.value)
  return store.mistakes.map(mistake => ({
    mistake,
    action: mistakeRepairAction(mistake, unavailable.has(String(mistake.mistakeId))),
  }))
})
function noRepair(): void {
  withoutRepair.value = [...withoutRepair.value, repairPracticeId.value]
  closeRepair()
  notify(mobileT('verifiedPractice.repairEmpty'), 'info')
}
function selectView(next: View): void {
  if (next === view.value) return
  // #ifdef H5
  if (typeof window !== 'undefined' && reportRoute(window.location.hash)?.requested !== next
      && window.location.hash.split('?')[0] === '#' + PATH) {
    const query = new URLSearchParams(window.location.hash.split('?').slice(1).join('?'))
    query.set('view',next)
    window.history.replaceState(window.history.state,'','#'+PATH+'?'+query.toString())
  }
  // #endif
  const generation = ++pageGeneration
  const revision = session.identityRevision
  clearShare()
  retryNotice.value = ''
  repairPracticeId.value = ''
  view.value = next
  if (next === 'mistakes') { initialized.value = true; return }
  initialized.value = false
  void store.loadReport(next).finally(() => {
    if (!pageCurrent(generation, revision)) return
    retainShareForConfirmedPeriod()
    initialized.value = true
  })
}
function retryPage(): void { loadCurrent() }
function retryMistake(mistake: B10Mistake): void {
  if (retryingId.value !== null || mistake.mistakeStatus === 'MASTERED') return
  const generation = ++retryGeneration
  const revision = session.identityRevision
  retryingId.value = mistake.mistakeId
  retryNotice.value = ''
  const current = () => generation === retryGeneration && revision === session.identityRevision
  void store.startMistakeRetry(mistake.mistakeId).then(() => {
    if (!current()) return
    retryNotice.value = store.status === 'error' || store.status === 'offline' ? reportT('mistakes.retryFailed') : reportT('mistakes.retryAccepted')
  }).catch(() => { if (current()) retryNotice.value = reportT('mistakes.retryFailed') }).finally(() => { if (current()) retryingId.value = null })
}
onBeforeUnmount(() => {
  // #ifdef H5
  stopReportRoute()
  // #endif
  shareGeneration += 1
  shareAttempt = null
  revokeAttempt = null
  shareBusy.value = false
})
async function issueShare(): Promise<void> {
  if (shareBusy.value || view.value === 'mistakes' || !store.report?.period) return
  if (!session.isAuthenticated || !session.isLearningReady) return
  if (availability.value !== 'READY') return
  const kind = view.value
  const previewDigest=confirmedDigest.value
  if (!/^[a-f0-9]{64}$/.test(previewDigest) || previewDigest!==store.report.period.previewDigest) {
    shareError.value=revisionText(b10UiLocale.value).previewChanged
    loadCurrent()
    return
  }
  const attempt = ensureShareAttempt(kind, store.report.period)
  if (!attempt) return
  const generation = ++shareGeneration
  const revision = session.identityRevision
  shareBusy.value = true
  shareError.value = ''
  shareNote.value = ''
  try {
    const response = await b10LearningApi.issueReportShare(kind, { idempotencyKey: attempt.key, date: attempt.date, previewDigest })
    if (generation !== shareGeneration || revision !== session.identityRevision || shareAttempt !== attempt) return
    const receipt = shareReceipt(response)
    if (!receipt) { shareError.value = reportT('share.invalid'); return }
    shareRef.value = receipt.ref
    shareNote.value = reportT('share.issued')
  } catch (error) {
    if (generation !== shareGeneration || revision !== session.identityRevision || shareAttempt !== attempt) return
    if (typeof error==='object' && error && 'status' in error && error.status===412) {
      shareError.value=revisionText(b10UiLocale.value).previewChanged
      shareAttempt=null
      shareBusy.value=false
      loadCurrent()
    } else shareError.value = reportT('share.failed')
  } finally {
    if (generation === shareGeneration && shareAttempt === attempt) shareBusy.value = false
  }
}
async function revokeShare(): Promise<void> {
  if (shareBusy.value || !shareRef.value) return
  const generation = ++shareGeneration
  const revision = session.identityRevision
  const attempt = shareAttempt
  const ref = shareRef.value
  if (!revokeAttempt || revokeAttempt.ref !== ref) {
    revokeAttempt = { ref, key: createClientId('mb016-report-share-revoke') }
  }
  const revokeKey = revokeAttempt.key
  shareBusy.value = true
  shareError.value = ''
  try {
    await b10LearningApi.revokeReportShare(ref, { idempotencyKey: revokeKey })
    if (generation !== shareGeneration || revision !== session.identityRevision) return
    shareRef.value = ''
    if (shareAttempt === attempt) shareAttempt = null
    if (revokeAttempt?.ref === ref) revokeAttempt = null
    shareNote.value = reportT('share.revoked')
  } catch {
    if (generation === shareGeneration && revision === session.identityRevision) shareError.value = reportT('share.revokeFailed')
  } finally {
    if (generation === shareGeneration) shareBusy.value = false
  }
}
function copyTextToClipboard(value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    getUniRuntime().setClipboardData({ data: value, success: () => resolve(), fail: () => reject(new Error('copy failed')) })
  })
}
async function copyShare(): Promise<void> {
  if (!sharePageUrl.value || shareBusy.value) return
  const generation = shareGeneration
  shareBusy.value = true
  try {
    await copyTextToClipboard(sharePageUrl.value)
    if (generation === shareGeneration) shareNote.value = reportT('share.copied')
  } catch {
    if (generation === shareGeneration) shareError.value = reportT('share.copyFailed')
  } finally {
    if (generation === shareGeneration) shareBusy.value = false
  }
}
function previewShare(): void {
  if (!shareRef.value) return
  void openUniPage(`/pages/report-share/report-share?ref=${shareRef.value}`)
}
function primaryClick(): void {
  const action = primaryAction.value
  if (action === 'login') {
    session.setReturnTo(PATH)
    void openUniPage('/pages/login/login')
    return
  }
  if (action === 'retry') { retryPage(); return }
  if (action === 'practice') { void openUniPage('/pages/b2-practice/b2-practice'); return }
  if (action === 'share') {
    confirmedDigest.value=period.value?.previewDigest ?? ''
    shareDecision.value='issue'
    return
  }
  if (action === 'copy') { void copyShare() }
}
watch(() => session.identityRevision, () => {
  // #ifdef H5
  const preserve = preserveInitialTab(session,initialized.value)
  // #endif
  pageGeneration += 1
  retryGeneration += 1
  clearShare()
  retryingId.value = null
  withoutRepair.value = []
  retryNotice.value = ''
  let resetTab = true
  // #ifdef H5
  // Session recovery on first load is distinct from a change of account.
  resetTab = !preserve
  if (resetTab) showSkillReport.value = false
  // #endif
  if (resetTab) view.value = 'mistakes'
  initialized.value = false
  if (session.isAuthenticated) void showPage()
})
watch(() => session.isAuthenticated, (authenticated) => {
  if (authenticated) return
  pageGeneration += 1
  retryGeneration += 1
  clearShare()
  retryingId.value = null
  retryNotice.value = ''
  accessDenied.value = true
  initialized.value = true
})
onShow(() => {
  // #ifdef H5
  if (typeof window !== 'undefined') window.addEventListener('hashchange',onReportRouteChange)
  // #endif
  void showPage()
})
onHide(() => {
  // #ifdef H5
  stopReportRoute()
  // #endif
  pageGeneration += 1
  retryGeneration += 1
  // Preview hides the page. Invalidate late share, revoke, and copy replies.
  // The attempt key, its period, and a ref already confirmed stay for this page.
  shareGeneration += 1
  shareBusy.value = false
  retryingId.value = null
  retryNotice.value = ''
  initialized.value = false
})
</script>

<template>
  <view id="private-report-page" class="yx-page report-page" :class="themeClass" :style="experienceStyle" :data-motion="experienceMotion" :data-report-state="pageState">
    <PageGestures :paused="Boolean(shareDecision) || Boolean(repairPracticeId)" :refresh="() => view === 'mistakes' ? store.loadMistakes(true) : store.loadReport(view, true)" />
    <MobilePageHeader :tone="view === 'mistakes' ? 'pink' : 'gold'" page="b10-report" :title="reportT('title')" :show-settings="false" />
    <view class="report-body" @touchstart="swipe.start" @touchend="swipe.end" @touchcancel="swipe.cancel">
      <SlideFx :turn="`${VIEWS.indexOf(view)}|${view}`" :can="swipes" />
      <StudyEntry v-if="recap" :kind="recap" />
      <view class="report-tabs ios-segments" data-slide-still role="tablist" :aria-label="reportT('tabs.aria')">
        <button tabindex="0" type="button" role="tab" class="report-tab" :class="{ active: view === 'mistakes' }" :aria-selected="view === 'mistakes'" @click="selectView('mistakes')">{{ reportT('tabs.mistakes') }}</button>
        <button tabindex="0" type="button" role="tab" class="report-tab" :class="{ active: view === 'daily' }" :aria-selected="view === 'daily'" @click="selectView('daily')">{{ reportT('tabs.daily') }}</button>
        <button tabindex="0" type="button" role="tab" class="report-tab" :class="{ active: view === 'weekly' }" :aria-selected="view === 'weekly'" @click="selectView('weekly')">{{ reportT('tabs.weekly') }}</button>
      </view>

      <LearningPracticePanel v-if="repairing" :key="repairPracticeId" kind="repair"
        :target-id="repairPracticeId" @saved="store.loadMistakes()" @close="closeRepair" @empty="noRepair" />
      <template v-else>
      <SkeletonScreen v-if="pageState === 'loading'" class="report-loading" kind="cards" :label="view === 'mistakes' ? reportT('mistakes.loading') : reportT('report.loading')" />

      <view v-else-if="pageState === 'permission'" class="report-state-card" role="status">
        <StarArt name="lock" :size="148" live />
        <text class="report-state-title">{{ session.isAuthenticated ? reportT('error.permissionTitle') : reportT('noAccess.title') }}</text>
        <text class="report-state-body">{{ session.isAuthenticated ? reportT('error.permissionBody') : reportT('noAccess.body') }}</text>
      </view>
      <view v-else-if="pageState === 'error' || pageState === 'offline'" class="report-state-card" role="alert">
        <StarArt name="alert" :size="148" live />
        <text class="report-state-title">{{ pageState === 'offline' ? reportT('error.offlineTitle') : reportT(view === 'mistakes' ? 'mistakes.readFailed' : 'error.title') }}</text>
        <text class="report-state-body">{{ pageState === 'offline' ? reportT('error.offlineBody') : reportT('error.body') }}</text>
      </view>
      <view v-else-if="view === 'mistakes'" class="report-mistakes" :data-projection-version="store.projectionVersion">
        <view v-if="pageState === 'empty'" class="report-empty-card">
          <StarArt name="done" :size="148" live />
          <text class="report-empty-title" data-empty-book>{{ reportT(mistakeBookEmptyTitle(store.emptyStatus)) }}</text>
          <text class="report-state-body" data-zero-only>{{ reportT('mistakes.subtitle') }}</text>
        </view>
        <view v-else>

          <view class="report-mistake-list">
            <view v-for="{ mistake, action } in mistakeRows" :key="mistake.mistakeId" class="report-mistake-card" :data-remediation="mistake.remediationId ?? null" :data-mistake-item="mistake.itemId">
              <view :id="`mistake-${mistake.mistakeId}`" class="report-mistake-anchor" aria-hidden="true"></view>
              <view class="report-mistake-top"><text class="report-closure" data-closure>{{ closureText(mistake) }}</text><text v-if="mistake.mistakeStatus !== 'MASTERED' && mistake.masteryStatus" class="report-mastery">{{ masteryText(mistake.masteryStatus) }}</text></view>
              <view v-if="domainText(mistake.itemType)" class="report-mistake-subject"><StarArt :name="mistakeSpot(mistake.itemType)" :size="44" /><text class="report-mistake-category">{{ domainText(mistake.itemType) }}</text></view>
              <text class="report-mistake-prompt">{{ mistake.prompt || mobileT('verifiedPractice.noStem') }}</text>
              <text v-if="mistake.scheduledCheck" class="report-mastery" data-repair-scheduled>{{ interpolate(mobileT('verifiedPractice.scheduledCheck'), { date: mistake.scheduledCheck }) }}</text>
              <text v-else-if="mistake.variantStatus === 'PASSED' && mistake.mistakeStatus !== 'MASTERED'" class="report-mastery">{{ mobileT('verifiedPractice.legacyRepair') }}</text>
              <view class="report-reasons"><text v-for="reason in learnerReasons(mistake)" :key="reason.code" class="report-reason">{{ reason.label }}<template v-if="reason.evidence"> · {{ reason.evidence }}</template></text></view>
              <view v-if="action !== 'none'" class="report-mistake-actions">
                <text v-if="action === 'empty'" class="report-mastery">{{ mobileT('verifiedPractice.repairEmpty') }}</text>
                <button v-else-if="action === 'open' || action === 'check'" type="button" role="button" tabindex="0"
                  class="report-secondary-button" data-start-verified-repair @click="repairPracticeId = String(mistake.mistakeId)"><AppIcon name="pen" :size="18" />{{ mobileT(mistake.verificationDue ? 'verifiedPractice.verifyNow' : action === 'open' ? 'verifiedPractice.repair' : 'verifiedPractice.checkRepair') }}</button>
                <button v-else-if="action === 'legacy'" type="button" role="button" tabindex="0" class="report-secondary-button" :disabled="retryingId !== null" :aria-busy="retryingId === mistake.mistakeId ? 'true' : 'false'" @click="retryMistake(mistake)"><AppIcon name="refresh" :size="18" />{{ retryingId === mistake.mistakeId ? reportT('mistakes.retrying') : reportT(mistake.masteryStatus === 'REVIEW' ? 'mistakes.recordRetry' : 'mistakes.retry') }}</button>
              </view>
            </view>
          </view>
        </view>
        <!-- #ifdef H5 -->
        <LocalGrammarDesk v-if="LocalGrammarDesk && initialized && session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending"
          :key="session.identityRevision" mode="mistakes" />
        <view v-if="LocalSkillProgress && showSkillReport && session.isLearningReady
            && !session.learningConsentWithdrawn && !session.deletionPending" class="report-card">
          <LocalSkillProgress :key="session.identityRevision" read-only mistakes-only @open="openSkill" />
        </view>
        <!-- #endif -->
      </view>

      <view v-else class="report-detail-view">
        <view v-if="pageState === 'empty'" class="report-empty-card">
          <StarArt name="report" :size="148" live />
          <text class="report-empty-title">{{ reportT('report.emptyTitle') }}</text>
          <text class="report-state-body">{{ reportT('report.emptyBody') }}</text>
        </view>
        <view v-else class="report-card report-summary-card star-hero star-tone--gold">
          <StarSky tone="gold" />
          <view class="report-summary-art"><StarArt name="report" :size="104" live /></view>
          <view class="report-summary-head"><text class="report-section-title">{{ reportTitle }}</text><text class="report-tag" :class="`tag-${availability.toLowerCase()}`">{{ availabilityLabel }}</text></view>
          <text v-if="periodText" class="report-period">{{ periodText }}<text v-if="periodZone" class="report-zone">{{ periodZone }}</text></text>
          <text class="report-copy">{{ copyText }}</text>
          <view v-if="showStats" class="report-stats">
            <view class="report-stat"><text class="report-stat-value">{{ newItemsText }}</text><text class="report-stat-label">{{ reportT('stats.new') }}</text></view>
            <view class="report-stat"><text class="report-stat-value">{{ reviewItemsText }}</text><text class="report-stat-label">{{ reportT('stats.review') }}</text></view>
            <view v-if="durationText" class="report-stat"><text class="report-stat-value">{{ durationText }}</text><text class="report-stat-label">{{ reportT('stats.duration') }}</text></view>
          </view>
          <text v-if="isPartial" class="report-notice report-partial-note">{{ reportT('availability.partial') }}</text>
        </view>
        <view v-if="durationText" class="report-card report-duration-card"><text class="report-card-title">{{ reportT('stats.duration') }} {{ durationText }}</text><text class="report-muted">{{ durationNote }}</text></view>
        <!-- #ifdef H5 -->
        <LocalGrammarDesk v-if="LocalGrammarDesk && initialized && session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending"
          :key="session.identityRevision" mode="report" />
        <view v-if="LocalDailyArchive && session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending"
          class="report-card"><LocalDailyArchive :key="session.identityRevision" /></view>
        <view v-if="LocalSkillProgress && showSkillReport && session.isLearningReady
            && !session.learningConsentWithdrawn && !session.deletionPending"
          class="report-card"><LocalSkillProgress :key="session.identityRevision" read-only @open="openSkill" /></view>
        <!-- #endif -->
        <view v-if="suggestionText" class="report-card report-suggestion-card">
          <text class="report-card-title">{{ reportT('suggestion.prefix') }}{{ suggestionText }}</text>
        </view>
        <view v-if="showShare" class="report-card report-share-card">
          <view class="report-share-head"><text class="report-card-title">{{ reportT('share.title') }}</text><image class="report-info-icon report-share-icon" src="/static/figma-report-mistakes-169-667/imgIconInfo.svg" mode="aspectFit" aria-hidden="true" /></view>
          <text class="report-muted">{{ reportT('share.explainer') }}</text>
          <view v-if="shareRef" class="report-share-generated">
            <text class="report-share-mask">{{ shareMasked }}</text>
            <text class="report-muted">{{ reportT('share.copyHint') }}</text>
            <text v-if="!sharePageUrl" class="report-muted">{{ reportT('share.copyUnavailable') }}</text>
            <view class="report-share-actions"><button type="button" tabindex="0" class="report-text-button" @click="previewShare"><AppIcon name="eye" :size="18" />{{ reportT('share.preview') }}</button><button type="button" tabindex="0" class="report-text-button report-revoke" :disabled="shareBusy" @click="shareDecision='revoke'" ><AppIcon name="x" :size="18" />{{ shareBusy ? reportT('share.revokeBusy') : reportT('share.revoke') }}</button></view>
          </view>
        </view>
      </view>
      </template>
    </view>

    <view v-if="shareDecision && showShare" class="share-shade" @click.self="shareDecision=null">
      <view class="r5-panel ios-sheet" role="dialog" aria-modal="true" :aria-label="shareDecision==='issue'?shareCopy.preview:shareCopy.revokeTitle" @keydown.esc="shareDecision=null">
        <text class="report-card-title">{{ shareDecision==='issue'?shareCopy.preview:shareCopy.revokeTitle }}</text>
        <PublicReportSummary v-if="shareDecision==='issue'" :report="period" preview />
        <view v-else class="r5-notice">{{ shareCopy.revokeText }}</view>
        <view class="r5-controls">
          <button type="button" tabindex="0" role="button" class="r5-control alt" data-share-cancel @click="shareDecision=null">{{ shareCopy.cancel }}</button>
          <button type="button" tabindex="0" role="button" class="r5-control" data-share-confirm @click="decideShare"><AppIcon name="share" :size="18" />{{ shareDecision==='issue'?reportT('share.issue'):shareCopy.revoke }}</button>
        </view>
      </view>
    </view>
    <view v-if="primaryAction && !repairing" class="report-action-bar ios-bar">
      <button type="button" tabindex="0" class="report-primary" :disabled="primaryDisabled" :aria-busy="shareBusy || retryingId !== null ? 'true' : 'false'" @click="primaryClick">{{ primaryLabel }}<AppIcon name="arrow" :size="18" /></button>
    </view>

  </view>
</template>

<style scoped>
#private-report-page { position: relative; box-sizing: border-box; min-height: 100vh; padding: calc(4px + var(--ios-top)) 0 0; overflow-x: clip; background-color: var(--v2-bg); color: var(--v2-ink); font-family: var(--v2-font); }
#private-report-page * { box-sizing: border-box; }
/* The report scrolls within the H5 page. A root scroll timeline can stay
   at zero while report cards have already moved behind the sticky title. */
#private-report-page :deep(.mobile-topbar.ios-nav::before) {
  animation: none;
  opacity: 1;
  background: var(--ios-bg);
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  box-shadow: 0 1px 0 var(--ios-line);
}
.report-body { position: relative; z-index: 1; width: 100%; max-width: 760px; margin: 0 auto; padding: 0 18px calc(130px + env(safe-area-inset-bottom)); display: grid; gap: 14px; }
.report-title-block { display: grid; gap: 4px; padding-top: 8px; }
.report-title { display: block; color: var(--v2-ink); font-size: var(--v2-text-2xl); font-weight: 700; line-height: 1.3; }
.report-subtitle { display: block; color: var(--v2-mut); font-size: var(--v2-text-sm); line-height: 1.5; }
.report-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; padding: 4px; border: 1px solid var(--v2-line); border-radius: 16px; background: var(--v2-surface); }
.report-tab { display: flex; align-items: center; justify-content: center; min-height: 44px; padding: 8px 6px; border: 1px solid transparent; border-radius: 12px; background: transparent; color: var(--v2-mut); font: inherit; font-size: var(--v2-text-sm); font-weight: 600; line-height: 1.3; }
.report-tab.active { border-color: var(--v2-brand); background: var(--v2-soft); color: var(--v2-brand); }
.report-tab:focus-visible { outline: 2px solid var(--v2-focus); outline-offset: 2px; }
.report-loading { display: grid; gap: 12px; }
.report-loading-copy { color: var(--v2-mut); font-size: var(--v2-text-sm); }
.report-skeleton { display: grid; gap: 10px; padding: 20px; border: 1px solid var(--v2-line); border-radius: 22px; background: var(--v2-card); }
.report-skeleton-title { width: 150px; height: 24px; border-radius: 8px; background: var(--v2-surface); }
.report-skeleton-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.report-skeleton-row view { height: 64px; border-radius: 14px; background: var(--v2-surface); }
.report-skeleton-line { height: 16px; border-radius: 8px; background: var(--v2-surface); }
.report-loading-tips { display: flex; align-items: center; gap: 10px; color: var(--v2-mut); }
.report-dot-row { display: flex; align-items: center; gap: 4px; }
.report-dot { width: 8px; height: 8px; }
.report-state-card, .report-empty-card { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 24px 18px; border: 1px solid var(--v2-line); border-radius: 22px; background: var(--v2-card); text-align: center; }
.report-state-badge { display: flex; align-items: center; justify-content: center; width: 96px; height: 96px; border-radius: 50%; background: var(--v2-surface); }
.report-state-icon { width: 44px; height: 44px; }
.report-mascot { width: 120px; height: 120px; }
.report-state-title, .report-empty-title { color: var(--v2-ink); font-size: 18px; font-weight: 700; line-height: 26px; }
.report-state-body { color: var(--v2-mut); font-size: 15px; line-height: 1.55; }
.report-empty-card { margin-top: 8px; }
.report-info-icon { width: 28px; height: 28px; }
.report-section-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.report-section-title { color: var(--v2-ink); font-size: 17px; font-weight: 700; line-height: 1.4; }
.report-count { color: var(--v2-mut); font-size: 13px; }
.report-muted { display: block; color: var(--v2-mut); font-size: 13px; line-height: 1.6; }
.report-section-subtitle { margin-top: 4px; }
.report-mistake-list { display: grid; gap: 12px; }
.report-mistake-card, .report-card { display: grid; gap: 6px; padding: 16px; border: 1px solid var(--v2-line); border-radius: 20px; background: var(--v2-card); box-shadow: var(--v2-shadow); }
.report-mistake-top, .report-summary-head, .report-share-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.report-mistake-actions { display: flex; justify-content: flex-end; }
.report-mistake-card { position: relative; }
/* Leaves room for the header, which covers the top of the page. */
.report-mistake-anchor { position: absolute; top: calc(-60px - var(--ios-top)); }
.report-closure { display: inline-flex; width: fit-content; padding: 3px 10px; border-radius: 999px; background: var(--v2-warn-soft); color: var(--v2-warn); font-size: 12px; font-weight: 700; line-height: 1.4; }
.report-mastery { color: var(--v2-mut); font-size: 12px; }
.report-mistake-subject { display: flex; align-items: center; gap: 8px; }
.report-summary-art { float: right; margin: -4px -6px 0 8px; }
.report-mistake-category { color: var(--v2-ink); font-size: 16px; font-weight: 700; line-height: 22px; }
.report-mistake-prompt { color: var(--v2-ink); font-size: 15px; line-height: 22px; overflow-wrap: anywhere; }
.report-reasons { display: grid; gap: 3px; }
.report-reason { color: var(--v2-mut); font-size: 12px; line-height: 1.5; }
.report-secondary-button, .report-primary { display: flex; align-items: center; justify-content: center; min-height: 44px; padding: 10px 16px; border: 0; border-radius: 12px; background:var(--ios-accent-fill); color:var(--ios-on-accent); font: inherit; font-size: 14px; font-weight: 700; line-height: 1.4; }
.report-secondary-button { min-height: 44px; padding: 8px 18px; border-radius: 22px; font-size: 14px; font-weight: 600; }
.report-secondary-button:disabled, .report-primary:disabled { opacity: .55; }
.report-text-button { min-height: 44px; padding: 8px 16px; border: 0; border-radius: 22px; background: var(--ios-fill); color: var(--ios-accent); font: inherit; font-size: 14px; font-weight: 600; line-height: 1.4; }
.report-text-button:disabled { opacity: .55; }
.report-notice { display: block; padding: 9px 12px; border-radius: 10px; background: var(--v2-soft); color: var(--v2-brand); font-size: 12px; line-height: 1.5; }
.report-partial-note { background: var(--v2-warn-soft); color: var(--v2-warn); }
.report-error-copy { color: var(--v2-bad); font-size: 12px; line-height: 1.5; }
.report-detail-view { display: grid; gap: 14px; }
.report-summary-card { gap: 10px; }
.report-tag { display: inline-flex; flex: none; padding: 3px 10px; border-radius: 999px; background: var(--v2-ok-soft); color: var(--v2-ok); font-size: 12px; font-weight: 700; line-height: 1.4; }
.report-tag.tag-partial, .report-tag.tag-generating { background: var(--v2-warn-soft); color: var(--v2-warn); }
.report-tag.tag-failed, .report-tag.tag-unknown { background: var(--v2-bad-soft); color: var(--v2-bad); }
.report-period { display: block; color: var(--v2-mut); font-size: 12px; line-height: 1.5; }
.report-zone { color: var(--v2-mut); }
.report-copy { display: block; color: var(--v2-mut); font-size: 14px; line-height: 1.6; }
.report-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 4px; }
.report-stat { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; padding: 12px 8px; border-radius: 16px; background: var(--v2-surface); text-align: center; }
.report-stat-value { color: var(--v2-brand); font-size: 20px; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; }
.report-stat-label { color: var(--v2-mut); font-size: 12px; line-height: 1.4; }
.report-card-title { color: var(--v2-ink); font-size: 15px; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
.report-duration-card, .report-suggestion-card, .report-share-card { gap: 6px; }
.report-share-icon { width: 18px; height: 18px; }
.report-share-generated { display: grid; gap: 6px; padding-top: 4px; border-top: 1px solid var(--v2-line); }
.report-share-actions { display: flex; align-items: center; gap: 16px; }
.report-share-mask { color: var(--v2-ink); font-size: 14px; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
.report-revoke { justify-self: start; color: var(--v2-bad); }
.report-action-bar { position: fixed; right: 0; bottom: 0; left: 0; z-index: 20; display: grid; gap: 6px; padding: 12px 24px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid var(--v2-line); background: var(--v2-card); box-shadow: var(--v2-shadow); }
.report-action-note { color: var(--v2-mut); font-size: 11px; line-height: 1.4; text-align: center; }
.report-primary { width: 100%; min-height: 48px; font-size: 16px; }
.b10-theme--high-contrast .report-card, .b10-theme--high-contrast .report-mistake-card, .b10-theme--high-contrast .report-state-card, .b10-theme--high-contrast .report-empty-card, .b10-theme--high-contrast .report-detail-sheet { border-width: 2px; box-shadow: none; }
.b10-theme--high-contrast .report-action-bar { border-top-width: 2px; box-shadow: none; }
@media (max-width: 359px) { .report-body { padding-inline: 16px; } .report-action-bar { padding-inline: 16px; } .report-state-card, .report-empty-card, .report-card, .report-mistake-card { padding: 16px; } }
@media (prefers-reduced-motion: reduce) { #private-report-page * { animation: none !important; transition: none !important; } }
</style>

<style scoped>
.share-shade { position:fixed; inset:0; z-index:1000; display:grid; align-items:center; justify-items:center; background:var(--ios-scrim); padding:18px; }
.share-shade .r5-panel { display:grid; gap:16px; width:min(480px,100%); max-height:85vh; overflow:auto; }
.share-shade button { margin:0; line-height:1.5; }
/* The page gives every button a plain card look, so the sheet names its two buttons again. */
.share-shade .r5-controls .r5-control { border-color:transparent; color:var(--ios-on-accent); background:var(--ios-accent-fill); font-weight:700; }
.share-shade .r5-controls .r5-control.alt { color:var(--ios-accent); background:var(--ios-fill); }
</style>
