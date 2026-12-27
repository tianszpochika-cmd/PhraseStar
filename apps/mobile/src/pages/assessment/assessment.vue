<script setup lang="ts">
import { useNotice } from '../../platform/notice'
import TopNotice from '../../components/TopNotice.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
// #ifdef H5
// Public vue-router composition API only. The direct dependency is pinned to the
// same vue-router version @dcloudio/uni-h5 already resolves (4.4.4). Native and
// mini-program builds strip this H5-only block, and the native onBackPress path
// stays untouched.
import { isNavigationFailure, NavigationFailureType, onBeforeRouteLeave, useRouter } from 'vue-router'
// #endif
import { onBackPress, onHide, onReady, onShow } from '@dcloudio/uni-app'
import { revisionText } from '@englishflow/i18n/r5'
import { interpolate } from '@englishflow/i18n'
import AppIcon from '../../components/AppIcon.vue'
import StarBurst from '../../components/StarBurst.vue'
import StarSky from '../../components/StarSky.vue'
import StarArt from '../../components/StarArt.vue'
import PlacementReview from '../../components/PlacementReview.vue'
import { ensureMobilePageAccess } from '../../auth/navigation'
import { markPlacementEntryReached, selectOnboardingResumeStep } from '../../domain/onboarding-resume'
import { placementScorePercent } from '../../domain/placement-score'
import { mobileT, useMobileExperience } from '../../platform/experience'
import { getUniRuntime } from '../../platform/uni-runtime'
import { mobileI18n } from '../../platform/v2-foundation'
import { useLearnerContentStore } from '../../stores/learner-content'
import { useSessionStore } from '../../stores/session'
import { assessmentAssetsFor, assessmentResumeCount, assessmentScreen } from './assessment-screen'

const { experienceStyle, experienceMotion } = useMobileExperience()
const store = useLearnerContentStore()
const session = useSessionStore()
const pageRoot = ref<{ $el?: HTMLElement } | null>(null)
const selectedKey = ref('')
const startedAt = ref(Date.now())
const planCopy = computed(()=>revisionText(mobileI18n.locale))
const guidePending = ref(false)
const guideChecked = ref(false)
const startRequested = ref(false)
const pending = ref<'entry' | 'read' | 'submit' | 'retest' | 'navigate' | null>(null)
const errorKey = ref('')
const retestConfirmation = ref(false)
// Cached/show pages must not repaint the previous question/report while onShow
// re-validates the session; only the lightweight preparing state is visible.
const entryRevalidating = ref(true)
type Destination = 'back' | 'settings' | 'home' | 'today'
const leaveDestination = ref<Destination | null>(null)
let active = false
let navigationReady = false
let pageVisible = false
let allowingBack = false
let entryChecking = false
let operation = 0
let showSequence = 0
let draftQuestion = ''
// H5 browser-history guard state. One prompt at most. A one-use page-navigation
// permit marks an explicit, approved page-UI intent and is scoped to the exact
// operation, owner revision and intended internal destination.
let routeLeavePrompt: ((allow: boolean) => void) | null = null
type NavigationPermit = { operation: number; revision: number; destination: Destination; target: string; aliases?: string[] }
let navigationPermit: NavigationPermit | null = null
let navigationPermitTimer: ReturnType<typeof setTimeout> | null = null

const question = computed(() => store.placement.currentQuestion)
const report = computed(() => store.placement.report)
const isSkipped = computed(() => report.value?.resultKind === 'SKIPPED' || store.placement.status === 'SKIPPED')
const questionIdentity = computed(() => question.value ? `${store.placement.sessionId}:${question.value.questionId}:${question.value.itemId}:${question.value.stepIndex}` : '')
const busy = computed(() => pending.value !== null || store.placementStatus === 'loading')
const pageTitle = computed(() => mobileT(`assessment.${report.value || isSkipped.value ? 'resultTitle' : 'title'}`))
const scorePercent = computed(() => placementScorePercent(report.value?.score))
const countedReport = computed(() => {
  const full = report.value?.fullCount
  const total = report.value?.itemCount
  return report.value?.resultKind === 'ASSESSED' && typeof full === 'number' && Number.isFinite(full) && full >= 0 && typeof total === 'number' && Number.isFinite(total) && total >= full ? { full, total } : null
})
const totalSteps = computed(() => Number.isFinite(question.value?.totalSteps) ? Math.max(0, Math.floor(question.value?.totalSteps ?? 0)) : 0)
const reloadLabel = computed(() => mobileT(store.placement.sessionId?.startsWith('asess_') ? 'assessment.reload' : 'assessment.retryStart'))
const accepted = computed(() => Math.min(totalSteps.value, Math.max(0, Number.isFinite(store.placement.acceptedSequence) ? store.placement.acceptedSequence : 0)))
const progressPercent = computed(() => totalSteps.value > 0 ? accepted.value / totalSteps.value * 100 : 0)
const progressText = computed(() => copy('received', { count: number(accepted.value), total: number(totalSteps.value) }))
const completedText = computed(() => copy('completedCount', { count: number(accepted.value) }))
const questionText = computed(() => copy('questionCount', { current: number(question.value?.stepIndex ?? 0), total: number(totalSteps.value) }))
const heldCheckpoint = computed(() => Boolean(store.placement.sessionId?.startsWith('asess_') && !question.value && !report.value && !['loading', 'idle', 'offline', 'error', 'forbidden'].includes(store.placementStatus)))
const visualScreen = computed(() => assessmentScreen({
  leave: leaveDestination.value !== null,
  skipped: isSkipped.value,
  hasReport: Boolean(report.value),
  hasQuestion: Boolean(question.value),
  selected: Boolean(selectedKey.value),
  unconfirmed: Boolean(question.value) && (store.placementStatus === 'offline' || store.placementStatus === 'error' || errorKey.value === 'answerUnconfirmed'),
  guide: !entryRevalidating.value && guideChecked.value && guidePending.value,
  checkpoint: heldCheckpoint.value && !entryRevalidating.value,
}))
const visualAssets = computed(() => assessmentAssetsFor(visualScreen.value))
const resumeCount = computed(() => assessmentResumeCount(visualScreen.value, store.placement.acceptedSequence))
const questionAlert = computed(() => Boolean(question.value) && (errorKey.value === 'answerUnconfirmed' || store.placementStatus === 'offline' || store.placementStatus === 'error'))
useNotice(() => errorKey.value && !questionAlert.value && mobileT(`assessment.${errorKey.value}`))
useNotice(() => guidePending.value && store.lastError)
const pendingText = computed(() => {
  if (!guideChecked.value || pending.value === 'entry' || pending.value === 'read' || store.placementStatus === 'loading') return mobileT('assessment.preparing')
  if (store.placementStatus === 'forbidden') return mobileT('assessment.accessDenied')
  if (store.placementStatus === 'offline' || store.placementStatus === 'error') return mobileT('assessment.readFailed')
  return mobileT(`assessment.${heldCheckpoint.value ? 'checkpoint' : 'empty'}`)
})
const readingFailed = computed(() => store.placementStatus === 'offline' || store.placementStatus === 'error' || store.placementStatus === 'forbidden')
const planPending = computed(() => report.value?.resultKind === 'ASSESSED' && (pending.value === 'submit' || store.placementStatus === 'loading'))

function number(value: number): string { return mobileI18n.formatNumber(value) }
function copy(key: string, values: Record<string, string | number>): string { return interpolate(mobileT(`assessment.${key}`), values) }
function current(request: number, revision: number): boolean { return active && request === operation && revision === session.identityRevision && session.isAuthenticated }
function clearDraft(): void { selectedKey.value = ''; draftQuestion = ''; startedAt.value = Date.now() }
// A title update only applies to the currently visible, ready, authenticated page;
// a stale framework task (page already replaced/removed) must not surface as an
// unhandled rejection or change another page's title.
function syncTitle(): void {
  if (!active || !navigationReady || !pageVisible || !session.isAuthenticated) return
  try {
    const result: unknown = uni.setNavigationBarTitle({ title: pageTitle.value })
    if (result && typeof (result as Promise<unknown>).catch === 'function') (result as Promise<unknown>).catch(() => undefined)
  } catch { /* a failed title update never affects page state */ }
}
async function focus(id: string): Promise<void> {
  const revision = session.identityRevision, show = showSequence
  await nextTick()
  if (!active || revision !== session.identityRevision || show !== showSequence) return
  // #ifdef H5
  pageRoot.value?.$el?.querySelector<HTMLElement>(`#${id}`)?.focus({ preventScroll: true })
  // #endif
}
watch(questionIdentity, (identity) => {
  if (!active) return
  if (identity) {
    if (identity !== draftQuestion) { clearDraft(); draftQuestion = identity }
  } else if (report.value || isSkipped.value) clearDraft()
}, { flush: 'sync' })
watch(pageTitle, syncTitle, { flush: 'post' })
onReady(() => { navigationReady = true; syncTitle() })

function invalidate(): void {
  operation++; clearDraft(); pending.value = null; errorKey.value = ''
  retestConfirmation.value = false; leaveDestination.value = null
  clearNavigationPermit()
}
// Settle the pending H5 guard promise exactly once. No global bypass is left
// behind: the pointer is cleared before resolving and the router owns the URL.
function settleRouteLeave(allow: boolean): void {
  const settle = routeLeavePrompt
  routeLeavePrompt = null
  if (settle) settle(allow)
}
const PAGE_UI_TARGETS: Record<Exclude<Destination, 'back'>, string> = { settings: '/pages/settings/settings', home: '/pages/home/home', today: '/pages/today/today' }
function normalizeInternalPath(path: unknown): string {
  if (typeof path !== 'string') return ''
  const clean = path.split(/[?#]/)[0]
  return clean ? clean.replace(/^\/?/, '/') : ''
}
function clearNavigationPermit(operation?: number): void {
  if (!navigationPermit) return
  if (typeof operation === 'number' && navigationPermit.operation !== operation) return
  navigationPermit = null
  if (navigationPermitTimer !== null) { clearTimeout(navigationPermitTimer); navigationPermitTimer = null }
}
// A fulfilled/void navigate() is not proof that the route guard already ran, so
// navigate() never clears this permit in its own finally. The guard, a confirmed
// hide, a failure/rejection or this 4s expiry (matching the navigation timeout)
// consumes it; an unconsumed expiry reports the existing honest unconfirmed state
// only while that operation/owner is still current and the page is active.
function armNavigationPermit(permit: NavigationPermit): void {
  clearNavigationPermit()
  navigationPermit = permit
  navigationPermitTimer = setTimeout(() => {
    const currentPermit = navigationPermit
    if (!currentPermit || currentPermit.operation !== permit.operation || currentPermit.revision !== session.identityRevision) return
    if (!active) return
    navigationPermit = null
    navigationPermitTimer = null
    errorKey.value = 'navigationUnconfirmed'
  }, 4000)
}
function takeNavigationPermit(to: { path?: string }): boolean {
  const permit = navigationPermit
  if (!permit) return false
  // A permit belongs to one operation and owner: a changed operation (new
  // begin/load/submit) or owner must never inherit it, even after a void nav.
  if (permit.operation !== operation || permit.revision !== session.identityRevision) {
    clearNavigationPermit(permit.operation)
    return false
  }
  if (normalizeInternalPath(to.path) !== permit.target && !(permit.aliases || []).includes(normalizeInternalPath(to.path))) return false
  clearNavigationPermit(permit.operation)
  return true
}
function leave(): void { pageVisible = false; entryRevalidating.value = true; settleRouteLeave(false); active = false; showSequence++; invalidate() }
onHide(leave)
onBeforeUnmount(() => { leave(); navigationReady = false })
watch(() => session.identityRevision, () => {
  // A changed owner must not inherit the previous owner's pending navigation:
  // cancel that guard promise, then drop the old draft/prompt. The redirect or
  // navigation driven by the new auth state is a separate navigation and passes
  // the guard because the draft is already cleared.
  entryRevalidating.value = true
  settleRouteLeave(false)
  invalidate(); guideChecked.value = false; guidePending.value = false; startRequested.value = false
  if (active && !entryChecking) void enterPage()
}, { flush: 'sync' })

async function readPlacement(request: number, revision: number): Promise<void> {
  await store.loadPlacement()
  if (!current(request, revision)) return
  // Keep the existing single read-model retry; never invent a question or report.
  if (store.placementStatus === 'empty' && !report.value && !question.value) {
    await new Promise(resolve => setTimeout(resolve, 200))
    if (!current(request, revision)) return
    await store.loadPlacement('resume')
  }
  if (!current(request, revision)) return
  if (readingFailed.value && question.value) errorKey.value = 'answerUnconfirmed'
}
async function load(): Promise<void> {
  if (!active || busy.value) return
  if (!store.placement.sessionId?.startsWith('asess_')) {
    await enterPage()
    return
  }
  await loadKnownOrStart()
}
async function loadKnownOrStart(): Promise<void> {
  const request = ++operation, revision = session.identityRevision
  pending.value = 'read'; errorKey.value = ''
  try { await readPlacement(request, revision) }
  catch { if (current(request, revision)) errorKey.value = 'readFailed' }
  finally { if (current(request, revision)) pending.value = null }
}
async function begin(): Promise<void> {
  if (!active || busy.value || startRequested.value) return
  startRequested.value = true; guidePending.value = false
  await loadKnownOrStart()
}
async function submit(): Promise<void> {
  if (!active || busy.value || leaveDestination.value || !selectedKey.value || !question.value || !question.value.options.some(option => option.key === selectedKey.value)) return
  const request = ++operation, revision = session.identityRevision
  const identity = questionIdentity.value, answer = selectedKey.value
  pending.value = 'submit'; errorKey.value = ''
  try {
    await store.submitPlacementAnswer(answer, (Date.now() - startedAt.value) / 1000)
    if (!current(request, revision)) return
    // Store methods can resolve after a failed request. Only a changed server
    // question/report is progress; retain this page's selection for the same item.
    if (questionIdentity.value === identity) errorKey.value = 'answerUnconfirmed'
    else if (!question.value && !report.value && !isSkipped.value) errorKey.value = 'answerUnconfirmed'
  } catch { if (current(request, revision)) errorKey.value = 'answerUnconfirmed' }
  finally { if (current(request, revision)) pending.value = null }
}
function select(key: string): void {
  if (!active || busy.value || leaveDestination.value) return
  selectedKey.value = key; draftQuestion = questionIdentity.value
}
function askRetest(): void {
  if (!active || busy.value || !report.value || isSkipped.value) return
  retestConfirmation.value = true; errorKey.value = ''; void focus('assessment-retest-title')
}
function cancelRetest(): void {
  if (busy.value) return
  retestConfirmation.value = false; void focus('assessment-retest')
}
async function retest(): Promise<void> {
  if (!active || busy.value || !retestConfirmation.value || !report.value || isSkipped.value) return
  const request = ++operation, revision = session.identityRevision
  const previousReport = report.value.reportId
  pending.value = 'retest'; errorKey.value = ''
  try {
    await store.retestPlacement()
    if (!current(request, revision)) return
    if (store.placementStatus === 'error' || !question.value || report.value?.reportId === previousReport) errorKey.value = 'retestFailed'
    else { clearDraft(); draftQuestion = questionIdentity.value; retestConfirmation.value = false; void focus('assessment-title') }
  } catch { if (current(request, revision)) errorKey.value = 'retestFailed' }
  finally { if (current(request, revision)) pending.value = null }
}

// The uni page stack is the supported route source (the same global already used
// by onBackPress). A previous auth-landing form is not a valid return target: that
// hop only carried the user into the assessment, so page-local back goes home.
function currentPagePath(): string {
  if (typeof getCurrentPages !== 'function') return ''
  return normalizeInternalPath(getCurrentPages().at(-1)?.route)
}

const AUTH_LANDING_PATHS = new Set(['/pages/login/login', '/pages/register/register', '/pages/reset-password/reset-password', '/pages/onboarding/onboarding'])
function previousPagePath(): string {
  if (typeof getCurrentPages !== 'function') return ''
  const pages = getCurrentPages()
  if (pages.length < 2) return ''
  const route = pages.at(-2)?.route
  if (typeof route !== 'string') return ''
  const path = route.split(/[?#]/)[0]
  return path ? path.replace(/^\/?/, '/') : ''
}

class NavigationUnconfirmedError extends Error {}
async function navigate(destination: Destination): Promise<void> {
  if (!active || busy.value) return
  const request = ++operation, revision = session.identityRevision
  pending.value = 'navigate'; errorKey.value = ''
  try {
    const runtime = getUniRuntime() as ReturnType<typeof getUniRuntime> & { navigateBack?: (options: { delta: number }) => void | Promise<unknown> }
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => finish(new NavigationUnconfirmedError()), 4000)
      function finish(error?: unknown): void {
        if (settled) return
        settled = true; clearTimeout(timer)
        if (error) reject(error); else resolve()
      }
      try {
        if (!current(request, revision)) { finish(); return }
        const previous = destination === 'back' ? previousPagePath() : ''
        const currentPage = destination === 'back' ? currentPagePath() : ''
        // H5 page-local back always exits to the learning home tab, exactly like the
        // independent home button. The uni stack is not used to guess browser history:
        // after a real browser back it can still name this page or a stale utility page.
        let backToHome = false
        // #ifdef H5
        backToHome = true
        // #endif
        // Native keeps its usable-previous-page navigateBack, excluding this page and
        // auth landing pages.
        const canNavigateBack = destination === 'back' && !backToHome && Boolean(runtime.navigateBack) && Boolean(previous) && previous !== currentPage && !AUTH_LANDING_PATHS.has(previous)
        const target = destination === 'back'
          ? (canNavigateBack ? previous : PAGE_UI_TARGETS.home)
          : PAGE_UI_TARGETS[destination]
        // Every explicit approved page-UI intent (back/home/settings/today) gets a
        // one-use permit before pending='navigate' makes busy true; the H5 guard
        // consumes it for this operation/owner/exact target only.
        // uni-h5 normalizes a switchTab to the entry page (home) to the framework's
        // declared entry alias "/" before router.replace, so home-intent permits also
        // accept that single canonical alias. Other intents never accept "/".
        armNavigationPermit({ operation: request, revision, destination, target, aliases: target === PAGE_UI_TARGETS.home ? ['/'] : [] })
        let result: void | Promise<unknown>
        if (destination === 'back') {
          if (canNavigateBack && runtime.navigateBack) {
            allowingBack = true
            // Method call keeps the runtime `this` binding.
            try { result = runtime.navigateBack({ delta: 1 }) } finally { allowingBack = false }
          } else result = runtime.switchTab({ url: '/pages/home/home' })
        } else if (destination === 'home') result = runtime.switchTab({ url: '/pages/home/home' })
        else result = runtime.navigateTo({ url: destination === 'settings' ? '/pages/settings/settings' : '/pages/today/today' })
        void Promise.resolve(result).then(() => finish(), error => finish(error))
      } catch (error) { finish(error) }
    })
  } catch (error) { clearNavigationPermit(request); if (current(request, revision)) errorKey.value = error instanceof NavigationUnconfirmedError ? 'navigationUnconfirmed' : 'navigationFailed' }
  finally { if (current(request, revision)) pending.value = null }
}
function requestLeave(destination: Destination): void {
  if (!active || busy.value) return
  if (selectedKey.value && question.value) { leaveDestination.value = destination; void focus('assessment-leave-title') }
  else void navigate(destination)
}
function cancelLeave(): void {
  if (busy.value) return
  settleRouteLeave(false)
  leaveDestination.value = null; void focus('assessment-submit')
}
async function confirmLeave(): Promise<void> {
  if (busy.value || !leaveDestination.value) return
  const destination = leaveDestination.value
  leaveDestination.value = null
  // A browser-history prompt already owns a pending router navigation: allow that
  // original navigation instead of replaying a history delta or guessing a target.
  if (routeLeavePrompt) { settleRouteLeave(true); return }
  // The confirmed page-UI path uses the same central navigate() permit, so the
  // guard never asks twice and no separate bypass boolean is needed.
  await navigate(destination)
}
onBackPress(() => {
  if (!active) return false
  if (allowingBack) return false
  if (busy.value) return true
  if (selectedKey.value && question.value) { requestLeave('back'); return true }
  return false
})

// #ifdef H5
// Standard browser document-unload warning (beforeunload), deliberately NOT a
// popstate/history patch. It covers real reload/close/cross-document departure
// where the SPA route guard cannot run: only an active authenticated page with an
// unsent choice or an in-flight submit/retest write warns; clean or read-only
// states and already-confirmed page-UI navigation do not.
function beforeUnloadGuard(event: BeforeUnloadEvent): void {
  if (!active || !session.isAuthenticated) return
  // Only the permit of the current operation and owner exempts a document unload;
  // a stale permit from an older operation/owner never does.
  if (navigationPermit && navigationPermit.operation === operation && navigationPermit.revision === session.identityRevision) return
  const unsentChoice = Boolean(selectedKey.value && question.value)
  const inFlightWrite = pending.value === 'submit' || pending.value === 'retest'
  if (!unsentChoice && !inFlightWrite) return
  event.preventDefault()
  event.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', beforeUnloadGuard))
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnloadGuard))
// #endif

// #ifdef H5
// Public useRouter/afterEach: an old leave promise is invalidated only when public
// router facts show the user is back on this page (a successful or duplicated
// navigation to this route, e.g. browser forward) or a navigation actually left the
// page. A rejected *other* leave attempt (aborted/cancelled) must not clear the first
// confirmation. The draft stays and the next back asks again. Unmounted cleanup means
// no long-lived global guard remains.
const ASSESSMENT_PATH = '/pages/assessment/assessment'
const router = useRouter()
const removeRouteAfterEach = router.afterEach((to, from, failure) => {
  if (!routeLeavePrompt || !active) return
  const toPath = normalizeInternalPath(to.path)
  const duplicated = isNavigationFailure(failure, NavigationFailureType.duplicated)
  const returnedHere = toPath === ASSESSMENT_PATH && (failure === undefined || duplicated)
  const leftPage = failure === undefined && toPath !== ASSESSMENT_PATH
  if (!returnedHere && !leftPage) return
  // Public facts show this navigation was superseded/left, so let the framework's own
  // canceled check reject the old guard (CANCELLED) instead of resolving false, which
  // would be ABORTED and make vue-router revert the old history delta. Manual cancel,
  // owner change and unmount still resolve false separately.
  settleRouteLeave(true)
  leaveDestination.value = null
  void focus('assessment-submit')
})
onBeforeUnmount(removeRouteAfterEach)
// #endif

// #ifdef H5
// Public vue-router composition guard: the browser popstate changes the address bar
// before any navigation guard can veto it. Vue Router 4.4.4 reverts that URL with
// history.go(-delta) when this guard resolves false (cancel), and finalizes the
// original pop-navigation when it resolves true (confirm) - so no delta is replayed
// here. At most one prompt exists; a second popstate while prompting is vetoed
// without stacking a second dialog. Page-UI confirmations bypass this guard once.
onBeforeRouteLeave((to) => {
  if (!active || !session.isAuthenticated) return true
  // #ifdef H5
  // Development-only diagnosis: public RouteLocationNormalized path/meta plus this
  // page's own active/permit facts; never owner identities, tokens or headers.
  if (import.meta.env.DEV) {
    const permit = navigationPermit
    console.info('[assessment-nav-guard]', JSON.stringify({
      toPath: to.path,
      toMetaRoute: (to.meta as { route?: string } | undefined)?.route ?? null,
      toMetaIsEntry: Boolean((to.meta as { isEntry?: boolean } | undefined)?.isEntry),
      active,
      busy: busy.value,
      permitDestination: permit ? permit.destination : null,
      permitTarget: permit ? permit.target : null,
      permitAliases: permit ? permit.aliases || [] : [],
      permitOperationCurrent: Boolean(permit && permit.operation === operation),
    }))
  }
  // #endif
  // An approved page-UI navigation in flight passes once; no other navigation
  // (including a genuine browser back) may reuse that permit.
  if (takeNavigationPermit(to)) return true
  // Match the native busy lock: while a read/entry/submit/navigate is pending, veto
  // the navigation without prompting, even when no option is selected yet.
  if (busy.value) return false
  if (!selectedKey.value || !question.value) return true
  if (leaveDestination.value || routeLeavePrompt) return false
  leaveDestination.value = 'back'
  // Same focus target as requestLeave(), so a browser-back prompt is announced and
  // keyboard focus lands on the existing confirmation title.
  void focus('assessment-leave-title')
  return new Promise<boolean>((resolve) => { routeLeavePrompt = resolve })
})
// #endif

async function enterPage(): Promise<void> {
  const show = ++showSequence
  entryChecking = true; pending.value = 'entry'; errorKey.value = ''
  let revision = session.identityRevision
  let reachable = false
  try {
    if (!(await ensureMobilePageAccess('/pages/assessment/assessment'))) return
    if (!active || show !== showSequence) return
    reachable = true
    revision = session.identityRevision
    const request = ++operation
    pending.value = 'entry'
    try {
      const facts = await store.loadOnboardingResume()
      if (!current(request, revision)) return
      if (selectOnboardingResumeStep(facts) === 'assessment') {
        const storage = typeof sessionStorage === 'undefined' ? null : sessionStorage
        markPlacementEntryReached(storage, session.verifiedSubject)
      }
    } catch { /* An unread resume does not count as reaching the placement entry. */ }
    if (!current(request, revision)) return
    store.restore()
    guideChecked.value = true
    if (store.placement.sessionId?.startsWith('asess_')) {
      guidePending.value = false; pending.value = 'read'
      await readPlacement(request, revision)
    } else {
      // A second device has no local pointer. Only a confirmed absence may offer a new session.
      pending.value = 'read'
      await store.loadPlacement('resume')
      if (!current(request, revision)) return
      guidePending.value = store.placementStatus === 'empty'
      if (guidePending.value) startRequested.value = false
      if (readingFailed.value) errorKey.value = 'readFailed'
    }
  } catch { if (active && show === showSequence) { guideChecked.value = true; errorKey.value = 'readFailed' } }
  finally {
    if (show === showSequence) {
      entryChecking = false
      if (active) {
        pending.value = null
        if (revision !== session.identityRevision) void enterPage()
        else { if (reachable) entryRevalidating.value = false; await nextTick(); syncTitle() }
      }
    }
  }
}
onShow(() => { active = true; pageVisible = true; entryRevalidating.value = true; void enterPage() })
</script>

<template>
  <view id="assessment-page" ref="pageRoot" class="assessment-page" :style="experienceStyle" :data-motion="experienceMotion" :data-assessment-screen="visualScreen" :aria-busy="busy">
    <StarSky tone="gold" page />
    <view class="assessment-shell">
      <TopNotice />
      <view class="assessment-navigation ios-nav">
        <button id="assessment-back" class="assessment-nav-button ios-round" role="button" tabindex="0" :disabled="busy" :aria-disabled="busy" @click="requestLeave('back')"><AppIcon name="back" :size="22" /><text class="assessment-sr">{{ mobileT('back') }}</text></button>
        <text id="assessment-title" class="assessment-title ios-nav-title" role="heading" aria-level="1" tabindex="-1">{{ pageTitle }}</text>
        <button id="assessment-settings" class="assessment-nav-button assessment-settings ios-round" role="button" tabindex="0" :aria-label="mobileT('settings')" :disabled="busy" :aria-disabled="busy" @click="requestLeave('settings')"><AppIcon name="gear" :size="22" /></button>
      </view>

      <view v-if="leaveDestination" class="assessment-leave-overlay">
        <view id="assessment-leave-confirmation" class="assessment-confirmation ios-sheet" role="alertdialog" aria-labelledby="assessment-leave-title" aria-describedby="assessment-leave-description">
          <text id="assessment-leave-title" class="assessment-confirm-title" role="heading" aria-level="2" tabindex="-1">{{ mobileT('assessment.leaveTitle') }}</text>
          <text id="assessment-leave-description" class="assessment-description">{{ mobileT('assessment.leaveDescription') }}</text>
          <view class="assessment-confirm-actions"><button id="assessment-leave-cancel" class="assessment-button assessment-secondary" role="button" tabindex="0" :disabled="busy" @click="cancelLeave">{{ mobileT('assessment.keepAnswering') }}</button><button id="assessment-leave-confirm" class="assessment-button assessment-primary" role="button" tabindex="0" :disabled="busy" @click="confirmLeave"><AppIcon name="logout" :size="18" />{{ mobileT('assessment.leaveConfirm') }}</button></view>
        </view>
      </view>

      <view v-if="!entryRevalidating && isSkipped" id="assessment-skipped" class="assessment-result">
        <view class="assessment-art"><StarArt name="goal" :size="148" live /></view>
        <view class="assessment-complete"><AppIcon name="flag" :size="20" /><text>{{ mobileT('assessment.skipped') }}</text></view>
        <text class="assessment-result-heading" role="heading" aria-level="2">{{ mobileT('assessment.unverified') }}</text>
        <text data-placement-card class="assessment-description">{{ mobileT('assessment.skippedDescription') }}</text>
        <text class="assessment-description">{{ report?.requestedStartingLevel ? copy('startingLevel', { level: report.requestedStartingLevel }) : mobileT('assessment.startingLevelUnknown') }}</text>
        <view class="assessment-actions"><button id="assessment-skipped-today" class="assessment-button assessment-primary" role="button" tabindex="0" :disabled="busy || store.ensuringPlan" @click="store.planNotice ? store.skipToPlan() : requestLeave('today')"><AppIcon name="calendar" :size="18" />{{ store.ensuringPlan ? planCopy.savingPlan : store.planNotice ? planCopy.retryPlan : mobileT('assessment.today') }}</button></view>
      </view>

      <view v-else-if="!entryRevalidating && report" id="assessment-report" class="assessment-result">
        <view class="assessment-art"><StarArt name="done" :size="148" live /><StarBurst /></view>
        <view class="assessment-complete"><view class="assessment-complete-icon"><AppIcon name="check" :size="20" /></view><text>{{ mobileT('assessment.completed') }}</text></view>
        <view data-placement-card class="assessment-result-facts">
          <text v-if="countedReport" class="assessment-answer-count">{{ copy('answerCount', { full: number(countedReport.full), total: number(countedReport.total) }) }}</text>
          <text v-if="!report.cefrLevel && scorePercent === null" class="assessment-description">{{ mobileT('assessment.resultUnavailable') }}</text>
          <template v-else>
            <text v-if="report.cefrLevel" class="assessment-level">{{ report.cefrLevel }}</text>
            <text v-else class="assessment-description">{{ mobileT('assessment.levelUnavailable') }}</text>
            <text v-if="scorePercent !== null" class="assessment-score">{{ copy('score', { score: number(scorePercent) }) }}</text>
            <text v-else class="assessment-description">{{ mobileT('assessment.scoreUnavailable') }}</text>
          </template>
        </view>
        <text class="assessment-saved">{{ mobileT('assessment.saved') }}</text>
        <text v-if="planPending" class="assessment-description" role="status">{{ mobileT('assessment.planPending') }}</text>
        <text v-else-if="store.planNotice" class="assessment-error" role="alert">{{ mobileT('assessment.planUnavailable') }}</text>
        <view class="assessment-actions"><button id="assessment-today" class="assessment-button assessment-primary" role="button" tabindex="0" :disabled="busy || retestConfirmation" :aria-disabled="busy || retestConfirmation" @click="requestLeave('today')"><AppIcon name="calendar" :size="18" />{{ mobileT('assessment.today') }}</button><button id="assessment-retest" class="assessment-button assessment-secondary" role="button" tabindex="0" :disabled="busy || retestConfirmation" :aria-disabled="busy || retestConfirmation" @click="askRetest"><AppIcon name="refresh" :size="18" />{{ mobileT('assessment.retest') }}</button></view>
        <view v-if="retestConfirmation" id="assessment-retest-confirmation" class="assessment-confirmation ios-sheet" role="alertdialog" aria-labelledby="assessment-retest-title" aria-describedby="assessment-retest-description">
          <text id="assessment-retest-title" class="assessment-confirm-title" role="heading" aria-level="2" tabindex="-1">{{ mobileT('assessment.retestTitle') }}</text>
          <text id="assessment-retest-description" class="assessment-description">{{ mobileT('assessment.retestDescription') }}</text>
          <view class="assessment-confirm-actions"><button id="assessment-retest-cancel" class="assessment-button assessment-secondary" role="button" tabindex="0" :disabled="busy" @click="cancelRetest">{{ mobileT('assessment.cancel') }}</button><button id="assessment-retest-confirm" class="assessment-button assessment-primary" role="button" tabindex="0" :disabled="busy" @click="retest"><AppIcon name="refresh" :size="18" />{{ mobileT(pending === 'retest' ? 'assessment.retesting' : 'assessment.confirmRetest') }}</button></view>
        </view>
        <text class="assessment-note">{{ mobileT('assessment.planUnchanged') }}</text>
        <PlacementReview v-if="report.resultKind === 'ASSESSED' && report.reportId" :report-id="report.reportId" />
      </view>

      <view v-else-if="!entryRevalidating && question" id="assessment-question" class="assessment-question">
        <view class="assessment-scroll">
          <view class="assessment-card">
            <view class="assessment-eyebrow"><image class="assessment-icon assessment-icon--brand" :src="visualAssets.target" mode="aspectFit" aria-hidden="true" /><text>{{ questionText }}</text></view>
            <view class="assessment-progress" role="progressbar" :aria-label="mobileT('assessment.progress')" :aria-valuemin="0" :aria-valuemax="totalSteps" :aria-valuenow="accepted" :aria-valuetext="progressText"><view class="assessment-progress-value" :style="{ width: `${progressPercent}%` }" /></view>
            <text class="assessment-meta">{{ progressText }}</text>
            <text class="assessment-stem" role="heading" aria-level="2">{{ question.stemText }}</text>
            <view class="assessment-options" role="group" :aria-label="mobileT('assessment.answers')">
              <button v-for="option in question.options" :id="`assessment-option-${option.key}`" :key="option.key" class="assessment-option" :class="{ 'is-selected': selectedKey === option.key }" role="button" tabindex="0" :aria-pressed="selectedKey === option.key" :disabled="busy || !!leaveDestination" :aria-disabled="busy || !!leaveDestination" @click="select(option.key)">
                <view class="assessment-option-key"><image v-if="selectedKey === option.key" class="assessment-check" :src="visualAssets.check" mode="aspectFit" aria-hidden="true" /><text v-else>{{ option.key }}</text></view>
                <text class="assessment-option-text">{{ option.text }}</text>
                <view v-if="selectedKey === option.key" class="assessment-selected"><text>{{ mobileT('assessment.selected') }}</text></view>
              </button>
            </view>
            <view v-if="questionAlert" id="assessment-error" class="assessment-inline-alert" role="alert"><view class="assessment-error-badge"><image class="assessment-error-icon" :src="visualAssets.error" mode="aspectFit" aria-hidden="true" /></view><text>{{ mobileT(`assessment.${errorKey || 'answerUnconfirmed'}`) }}</text></view>
            <text class="assessment-note">{{ mobileT('assessment.localChoice') }}</text>
          </view>
          <view v-if="visualScreen === 'question'" class="assessment-tip"><image class="assessment-dot assessment-icon assessment-icon--ink" :src="visualAssets.questionDot" mode="aspectFit" aria-hidden="true" /><view><text class="assessment-tip-title">{{ mobileT('assessment.progress') }}</text><text class="assessment-description assessment-reason">{{ mobileT('assessment.localChoice') }}</text></view></view>
        </view>
        <view class="assessment-actions assessment-dock"><button v-if="store.placementStatus === 'offline' || store.placementStatus === 'error' || errorKey === 'answerUnconfirmed'" id="assessment-reload-answer" class="assessment-button assessment-primary" role="button" tabindex="0" :disabled="busy || !!leaveDestination" :aria-disabled="busy || !!leaveDestination" @click="load"><AppIcon name="refresh" :size="18" />{{ reloadLabel }}</button><button v-else id="assessment-submit" class="assessment-button assessment-primary" role="button" tabindex="0" :disabled="busy || !selectedKey || !!leaveDestination" :aria-disabled="busy || !selectedKey || !!leaveDestination" @click="submit"><AppIcon name="check" :size="18" />{{ mobileT(pending === 'submit' ? 'assessment.submitting' : 'assessment.submit') }}</button></view>
      </view>

      <view v-else-if="!entryRevalidating && guideChecked && guidePending" id="assessment-guide" class="assessment-guide">
        <view class="assessment-scroll">
          <view class="assessment-art"><StarArt name="assessment" :size="168" live /></view>
          <view class="assessment-card">
            <view class="assessment-kicker"><image class="assessment-icon assessment-icon--brand" :src="visualAssets.sparkles" mode="aspectFit" aria-hidden="true" /><text class="assessment-guide-title" role="heading" aria-level="2">{{ mobileT('assessment.start') }}</text></view>
            <text class="assessment-guide-lead">{{ mobileT('assessment.introduction') }}</text>
            <view class="assessment-guide-points">
              <view class="assessment-guide-point"><view class="assessment-guide-icon"><image class="assessment-icon assessment-icon--brand" :src="visualAssets.list" mode="aspectFit" aria-hidden="true" /></view><view><text class="assessment-point-title">{{ mobileT('assessment.answerHonestly') }}</text><text class="assessment-description assessment-reason">{{ mobileT('assessment.answerDescription') }}</text></view></view>
              <view class="assessment-guide-point"><view class="assessment-guide-icon"><image class="assessment-icon assessment-icon--brand" :src="visualAssets.chart" mode="aspectFit" aria-hidden="true" /></view><view><text class="assessment-point-title">{{ mobileT('assessment.viewResult') }}</text><text class="assessment-description assessment-reason">{{ mobileT('assessment.resultDescription') }}</text></view></view>
            </view>
          </view>
        </view>
        <button id="assessment-quick-start" class="assessment-button assessment-secondary" type="button" tabindex="0" :disabled="busy" @click="store.skipToPlan()"><AppIcon name="bolt" :size="18" />{{ planCopy.skip }}</button>
        <view class="assessment-actions assessment-dock"><button id="assessment-start" class="assessment-button assessment-primary" role="button" tabindex="0" :disabled="busy" :aria-disabled="busy" @click="begin">{{ mobileT('assessment.start') }}<AppIcon name="arrow" :size="18" /></button></view>
      </view>

      <view v-else id="assessment-pending" class="assessment-pending">
        <view class="assessment-scroll">
          <view class="assessment-art"><StarArt :name="readingFailed ? 'alert' : 'day'" :size="148" live /></view>
          <view v-if="visualScreen === 'resume'" class="assessment-card">
            <view class="assessment-eyebrow"><image class="assessment-icon assessment-icon--brand" :src="visualAssets.clock" mode="aspectFit" aria-hidden="true" /><text>{{ mobileT('assessment.progress') }}</text></view>
            <text class="assessment-guide-title" role="heading" aria-level="2">{{ reloadLabel }}</text>
            <text class="assessment-description" role="status">{{ pendingText }}</text>
            <view v-if="resumeCount !== null" class="assessment-resume-count"><image class="assessment-dot assessment-icon assessment-icon--ink" :src="visualAssets.resumeDot" mode="aspectFit" aria-hidden="true" /><text>{{ copy('completedCount', { count: number(resumeCount) }) }}</text></view>
          </view>
          <text v-else class="assessment-description" :role="readingFailed ? 'alert' : 'status'">{{ pendingText }}</text>
        </view>
        <view class="assessment-actions assessment-dock"><button v-if="guideChecked && !busy" id="assessment-reload" class="assessment-button assessment-primary" role="button" tabindex="0" @click="load"><AppIcon name="refresh" :size="18" />{{ reloadLabel }}</button><button id="assessment-pending-home" class="assessment-button assessment-secondary" role="button" tabindex="0" :disabled="busy" :aria-disabled="busy" @click="requestLeave('home')"><AppIcon name="home" :size="18" />{{ mobileT('assessment.home') }}</button></view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.assessment-page { box-sizing: border-box; display: flex; flex-direction: column; height: 100dvh; min-height: 100dvh; padding: calc(4px + var(--ios-top)) 20px 0; overflow:clip; background-color: var(--yx-r4-page-color); background-image: var(--yx-r4-home-image); color: var(--yx-text-primary); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; font-size: 16px; line-height: 1.5; }
.assessment-art { position: relative; display: flex; justify-content: center; margin: 4px 0 14px; }
.assessment-shell { display: flex; flex: 1 1 auto; flex-direction: column; width: 100%; max-width: 560px; min-height: 0; margin: 0 auto; }
.assessment-page .assessment-nav-button { position: relative; font: inherit; line-height: 1; }
.assessment-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.assessment-icon { display: block; width: 22px; height: 22px; flex: none; }
.assessment-card, .assessment-tip { border: 1px solid var(--yx-r4-glass-border); border-radius: 22px; background: var(--yx-r4-glass); box-shadow: var(--yx-r4-shadow-card); backdrop-filter: blur(var(--yx-r4-blur)); }
.assessment-card { padding: 20px; }
.assessment-tip { display: flex; align-items: flex-start; gap: 10px; margin-top: 14px; padding: 14px 16px; }
.assessment-tip-title { display: block; margin-bottom: 4px; font-size: 14px; font-weight: 650; }
.assessment-guide, .assessment-question, .assessment-pending, .assessment-result { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
.assessment-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
.assessment-result { overflow: auto; padding-bottom: calc(12px + env(safe-area-inset-bottom)); }
.assessment-eyebrow { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; color: var(--yx-brand); font-size: 13px; font-weight: 650; line-height: 1.4; }
.assessment-kicker { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; color: var(--yx-brand); }
.assessment-guide-title { display: block; margin: 0 0 8px; color: var(--yx-text-primary); font-size: 24px; font-weight: 650; line-height: 34px; overflow-wrap: anywhere; }
.assessment-kicker .assessment-guide-title { margin: 0; }
.assessment-guide-lead { display: block; margin: 0 0 16px; color: var(--yx-text-secondary); font-size: 14px; font-weight: 400; line-height: 22px; overflow-wrap: anywhere; }
.assessment-description { display: block; color: var(--yx-text-secondary); font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; }
.assessment-reason { font-size: 13px; line-height: 20px; }
.assessment-guide-points { display: grid; gap: 18px; }
.assessment-guide-point { display: grid; grid-template-columns: 48px minmax(0, 1fr); align-items: start; gap: 12px; }
.assessment-guide-icon { display: flex; align-items: center; justify-content: center; width: 48px; height: 48px; border-radius: 16px; background: var(--yx-surface-soft); }
.assessment-point-title { display: block; margin-bottom: 4px; color: var(--yx-text-primary); font-size: 15px; font-weight: 650; line-height: 22px; overflow-wrap: anywhere; }
.assessment-dot { width: 8px; height: 8px; }
.assessment-meta { display: block; margin: 8px 0 0; color: var(--yx-text-secondary); font-size: 13px; line-height: 1.4; }
.assessment-actions { display: grid; gap: 12px; margin-top: 20px; }
.assessment-dock { flex: none; margin-top: 0; padding-top: 12px; padding-bottom: calc(12px + env(safe-area-inset-bottom)); }
.assessment-page .assessment-button, .assessment-page .assessment-nav-button, .assessment-page .assessment-option { cursor: pointer; }
.assessment-page .assessment-button { box-sizing: border-box; display: flex; width: 100%; min-width: 0; min-height: 48px; align-items: center; justify-content: center; gap: 8px; margin: 0; padding: 12px 16px; border: 1px solid var(--yx-border); border-radius: 16px; font-family: inherit; font-size: 16px; font-weight: 650; line-height: 1.4; white-space: normal; overflow-wrap: anywhere; }
.assessment-page .assessment-primary { border-color: transparent; background-color: var(--yx-r4-cta-color); background-image: var(--yx-r4-cta-image); color: var(--yx-r4-on-cta); box-shadow: var(--yx-r4-shadow-cta); }
.assessment-page .assessment-secondary { background: var(--yx-surface-card); color: var(--yx-text-primary); }
.assessment-page .assessment-button[disabled], .assessment-page .assessment-button[aria-disabled="true"], .assessment-page .assessment-nav-button[disabled], .assessment-page .assessment-nav-button[aria-disabled="true"], .assessment-page .assessment-option[disabled], .assessment-page .assessment-option[aria-disabled="true"] { cursor: default; opacity: 1; }
.assessment-page .assessment-primary[disabled], .assessment-page .assessment-primary[aria-disabled="true"] { background-color: var(--yx-surface-soft); background-image: none; color: var(--yx-text-primary); border-color: var(--yx-border); box-shadow: none; opacity: 1; }
.assessment-note { display: block; margin-top: 16px; color: var(--yx-text-secondary); font-size: 14px; line-height: 1.6; text-align: center; overflow-wrap: anywhere; }
.assessment-progress { height: 6px; margin-top: 4px; overflow: hidden; border-radius: 6px; background: var(--yx-border); }
.assessment-progress-value { height: 100%; max-width: 100%; border-radius: inherit; background-color: var(--yx-r4-cta-color); background-image: var(--yx-r4-cta-image); }
.assessment-stem { display: block; margin: 18px 0 16px; font-size: 20px; font-weight: 650; line-height: 1.45; overflow-wrap: anywhere; }
.assessment-options { display: grid; gap: 12px; }
.assessment-page .assessment-option { box-sizing: border-box; display: flex; width: 100%; min-width: 0; min-height: 62px; align-items: center; gap: 12px; margin: 0; padding: 12px 14px; border: 1px solid var(--yx-border); border-radius: 16px; background: var(--yx-surface-card); color: var(--yx-text-primary); font-family: inherit; font-size: 16px; font-weight: 400; line-height: 1.45; text-align: left; white-space: normal; overflow-wrap: anywhere; }
.assessment-option-key { display: flex; flex: none; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 50%; background: var(--yx-surface-soft); color: var(--yx-text-primary); font-weight: 650; }
.assessment-check { width: 16px; height: 16px; }
.assessment-option-text { flex: 1 1 0; min-width: 0; }
.assessment-selected { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px; max-width: 7em; color: var(--yx-brand); font-size: 14px; font-weight: 650; }
.assessment-page .assessment-option.is-selected { border-color: var(--yx-brand); background: var(--yx-brand-soft); }
.is-selected .assessment-option-key { background-color: var(--yx-action); background-image: none; color: var(--yx-on-brand); }
.assessment-inline-alert { display: flex; align-items: flex-start; gap: 10px; margin-top: 14px; color: var(--yx-danger); font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; }
.assessment-error-badge { display: flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: var(--yx-danger); }
.assessment-error-icon { width: 16px; height: 16px; }
.assessment-resume-count { display: flex; align-items: center; gap: 8px; margin-top: 14px; color: var(--yx-text-primary); font-size: 15px; font-weight: 650; }
.assessment-result { text-align: center; }
.assessment-complete { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 28px 0 20px; font-size: 16px; }
.assessment-complete-icon { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 50%; color: var(--yx-success); background: var(--yx-success-soft); }
.assessment-answer-count { color: var(--v2-ink); font-size: var(--v2-text-lg); font-weight: 650; }
.assessment-result-facts { display: grid; gap: 16px; }
.assessment-level { display: block; font-size: 64px; font-weight: 650; line-height: 1.2; overflow-wrap: anywhere; }
.assessment-score { display: block; font-size: 24px; line-height: 1.4; }
.assessment-result-heading { display: block; margin-bottom: 16px; font-size: 24px; font-weight: 650; line-height: 1.4; }
.assessment-saved { display: block; margin: 28px 0 0; padding: 24px 0 0; border-top: 1px solid var(--yx-border); color: var(--yx-text-secondary); }
.assessment-result > .assessment-description { margin-top: 16px; }
.assessment-error { display: block; margin: 12px 0; color: var(--yx-danger); font-size: 16px; line-height: 1.5; overflow-wrap: anywhere; }
.assessment-leave-overlay { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--ios-scrim); }
.assessment-confirmation { margin: 16px 0 24px; padding: 20px; border: 1px solid var(--yx-border); border-radius: 20px; background: var(--yx-surface-card); text-align: left; }
.assessment-leave-overlay .assessment-confirmation { width: min(310px, 100%); margin: 0; }
.assessment-confirm-title { display: block; margin-bottom: 8px; font-size: 18px; font-weight: 650; line-height: 1.4; overflow-wrap: anywhere; }
.assessment-confirm-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 20px; }
.assessment-confirm-actions .assessment-button { flex: 1 1 8em; width: auto; min-width: 0; }
.assessment-page button::after { border: 0; }
.assessment-page button:focus-visible, .assessment-page .assessment-option:focus-visible, .assessment-page .assessment-nav-button:focus-visible { outline: 2px solid var(--yx-focus); outline-offset: 3px; }
:global(:root[data-theme="high-contrast"] .assessment-page) { background-image: none; }
:global(:root[data-theme="high-contrast"] .assessment-page .assessment-primary) { background-color: var(--closed-cta-background); background-image: none; color: var(--closed-cta-on); box-shadow: none; }
:global(:root[data-theme="high-contrast"] .assessment-page .assessment-primary[disabled]), :global(:root[data-theme="high-contrast"] .assessment-page .assessment-primary[aria-disabled="true"]) { background-color: var(--yx-surface-card); background-image: none; color: var(--yx-text-primary); border-color: var(--yx-text-primary); box-shadow: none; opacity: 1; }
:global(:root[data-theme="high-contrast"] .assessment-page .assessment-card), :global(:root[data-theme="high-contrast"] .assessment-page .assessment-tip), :global(:root[data-theme="high-contrast"] .assessment-page .assessment-confirmation) { background: var(--yx-surface-card); backdrop-filter: none; box-shadow: none; }
:global(:root[data-theme="high-contrast"] .assessment-page .assessment-option.is-selected) { background: var(--yx-surface-card); border-color: var(--yx-text-primary); }
:global(:root[data-theme="high-contrast"] .assessment-page .is-selected .assessment-option-key) { background-color: var(--closed-cta-background); background-image: none; color: var(--closed-cta-on); }
:global(:root[data-theme="dark"] .assessment-page .is-selected .assessment-option-key) { background-color: var(--yx-r4-brand); background-image: none; color: var(--yx-r4-ink); }
:global(:root[data-theme="dark"] .assessment-page .assessment-check), :global(:root[data-theme="high-contrast"] .assessment-page .assessment-check) { filter: brightness(0); }
:global(:root[data-theme="dark"] .assessment-page .assessment-icon--ink), :global(:root[data-theme="high-contrast"] .assessment-page .assessment-icon--ink) { filter: invert(1); }
:global(:root[data-theme="dark"] .assessment-page .assessment-icon--brand), :global(:root[data-theme="high-contrast"] .assessment-page .assessment-icon--brand) { filter: brightness(2.2) saturate(.8); }
:global(:root[data-theme="dark"] .assessment-page .assessment-error-badge), :global(:root[data-theme="high-contrast"] .assessment-page .assessment-error-badge) { background: var(--yx-surface-card); border: 1px solid var(--yx-danger); }
@media (max-width: 360px) { .assessment-page { padding-right: 16px; padding-left: 16px; } .assessment-card { padding: 16px; } }
@media (max-width: 599px) {
  .assessment-page .assessment-option.is-selected { display: grid; grid-template-columns: auto minmax(0, 1fr); }
  .assessment-option.is-selected .assessment-selected { grid-column: 2 / -1; justify-content: flex-start; max-width: none; }
}
@media (max-width: 390px) { .assessment-guide-title { font-size: 22px; line-height: 30px; } }
@media (min-width: 768px) { .assessment-shell { max-width: 720px; } .assessment-page { padding-top: calc(24px + var(--ios-top)); } .assessment-dock { padding-bottom: calc(24px + env(safe-area-inset-bottom)); } }
@media (prefers-reduced-motion: reduce) { .assessment-page * { animation: none; transition: none; } }
</style>
