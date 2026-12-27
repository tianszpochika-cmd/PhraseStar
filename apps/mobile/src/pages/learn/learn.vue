<script setup lang="ts">
import { labelField } from '../../platform/native-field-label'
import { useNotice } from '../../platform/notice'
import SkeletonScreen from '../../components/SkeletonScreen.vue'
import MobilePageHeader from '../../components/MobilePageHeader.vue'
import GlassTabBar from '../../components/GlassTabBar.vue'
import StudyEntry from '../../components/StudyEntry.vue';
import PageGestures from '../../components/PageGestures.vue'
import AppIcon from '../../components/AppIcon.vue'
import CourseRow from '../../components/CourseRow.vue'
import StarArt from '../../components/StarArt.vue'
import StarRow from '../../components/StarRow.vue'
import StarSky from '../../components/StarSky.vue'
import { courseSubject, subjectsIn, type CourseSubject } from '../../domain/course-subject'
import { SPOTS } from '../../theme/spots'
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import { onHide, onLoad, onShow } from '@dcloudio/uni-app'
import { interpolate } from '@englishflow/i18n'
import { mobileLearnerContentApi } from '../../api/learner-content'
import { MobileApiError } from '../../api/client'
import type { MobileB18ReviewQueueItem } from '../../api/b18-learning'
import type { MobileContentCard, MobileContentDetail } from '../../domain/learner-content'
import { shelfNote } from '../../domain/content-release'
import { isAccessibleContent } from '../../domain/plan-today'
import { reviewFailureCopy } from '../../domain/review-stage'
import { STAGE_PROJECTION } from '../../domain/stage-projection'
import {
  accessibleShelf,
  classifyLearnShelf,
  contentMetaLabel,
  learnerUnits,
  learnSurface,
  matchShelf,
  readStatusKind,
  reviewFacing,
  rightsBlocked,
  stageFacing,
  versionBlocked,
  type LearnShelfKind,
} from './learn-page'
import { currentMobilePagePath, ensureMobilePageAccess } from '../../auth/navigation'
import { mobileT, useMobileExperience } from '../../platform/experience'
import { mobileI18n } from '../../platform/v2-foundation'
import { b10ThemeMode } from '../../platform/b10-foundation'
import { consumePendingNavigationQuery, openUniPage } from '../../platform/uni-runtime'
import { reviewEmpty } from '../../domain/review-history'
import { hideKeyboard, refreshFailed } from '../../platform/touch'
import { useSessionStore } from '../../stores/session'
import { useLearnerContentStore } from '../../stores/learner-content'
import { useB18LearningStore } from '../../stores/b18-learning'


const session = useSessionStore()
// #ifdef H5
const outlineRequested = ref(false)
const LocalOutline = import.meta.env.DEV && import.meta.env.VITE_LOCAL_OUTLINE === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
  ? defineAsyncComponent(() => import('../../components/LocalOutline.vue')) : null
const outlineOwner = computed(() => LocalOutline && outlineRequested.value && gateReady.value
  && session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending
  ? session.verifiedSubject : null)
// #endif
const showOutline = computed(() => {
  // #ifdef H5
  return Boolean(outlineOwner.value)
  // #endif
  // #ifndef H5
  return false
  // #endif
})
const store = useLearnerContentStore()
const learning = useB18LearningStore()
const { experienceStyle, experienceMotion, theme } = useMobileExperience()
const themeClass = computed(() => `b10-theme--${b10ThemeMode.value}`)
const uiLocale = ref(mobileI18n.locale)
const stopLocale = mobileI18n.subscribe((state) => { uiLocale.value = state.locale })
onBeforeUnmount(stopLocale)
const english = computed(() => uiLocale.value.toLowerCase().startsWith('en'))

const contentCode = ref('')
const taskId = ref('')
const content = ref<MobileContentDetail | null>(null)
const contentState = ref<'idle' | 'loading' | 'ready' | 'error' | 'auth' | 'denial' | 'unavailable' | 'rights' | 'version'>('idle')
useNotice(() => Boolean(taskId.value) && contentState.value === 'ready' && learnT('taskClosed'), 'info')
const contentError = ref<string | null>(null)
const progress=ref<{code:string;version:number;label:string}>()
const catalog = ref<MobileContentCard[]>([])
const catalogPhase = ref<'idle' | 'loading' | 'ready' | 'error' | 'unavailable' | 'denial'>('idle')
const courseQuery = ref('')
const pageVisible = ref(false)
const gateReady = ref(false)
let pageEpoch = 0
let readSeq = 0
let shelfSeq = 0
let activeSync = 0
let loadedContentCode = ''
let initialIntent: { contentCode: string; taskId: string } | null = null
let initialConsumed = false
let lastOwnerSubject: string | null = session.verifiedSubject

function learnT(key: string, values?: Record<string, unknown>): string {
  const message = mobileT(`learnPage.${key}`)
  return values ? interpolate(message, values) : message
}
function currentOwner(): string {
  return session.isAuthenticated && session.verifiedSubject ? `${session.verifiedSubject}:${session.identityRevision}` : ''
}
function onLearnRoute(): boolean {
  if (typeof window === 'undefined') return pageVisible.value
  const hash = window.location.hash
  if (!hash) return pageVisible.value
  return currentMobilePagePath() === '/pages/learn/learn'
}
function hashQueryValue(key: string): string {
  if (typeof window === 'undefined') return ''
  const hash = window.location.hash
  const queryIndex = hash.indexOf('?')
  if (queryIndex < 0) return ''
  return new URLSearchParams(hash.slice(queryIndex + 1)).get(key)?.trim() ?? ''
}
function hashContentCode(): string {
  return hashQueryValue('contentCode')
}
const PRACTICE = [
  { key: 'grammar', name: 'grammar', path: '/pages/b3-grammar/b3-grammar' },
  { key: 'reading', name: 'reading', path: '/pages/b11-reading/b11-reading' },
  { key: 'basic', name: 'assessment', path: '/pages/assessment/assessment' },
] as const
function open(path: string): void {
  openUniPage(path)
}
function completeReview(item: Parameters<typeof learning.complete>[0]): void {
  if (!item.completable || learning.busyItemId === item.queueItemId) return
  void learning.complete(item)
}
function reviewActionLabel(item: MobileB18ReviewQueueItem): string {
  if (item.completable) return learnT('startReview')
  return item.source === 'NEW' ? learnT('goLearn') : learnT('goPractice')
}
function reviewReason(item: MobileB18ReviewQueueItem): string {
  return item.source === 'NEW' ? learnT('reviewNewReason') : learnT('reviewAnswerReason')
}
function reviewAction(item: MobileB18ReviewQueueItem): void {
  if (item.completable) { completeReview(item); return }
  // Straight to where the item can be answered. Other due items are listed in today's tasks.
  const page = item.source === 'NEW' ? 'b2-vocabulary' : item.source === 'MISTAKE' || item.source === 'RETRY' ? 'b10-report' : 'today'
  openUniPage(`/pages/${page}/${page}`)
}
function reviewLabel(item: MobileB18ReviewQueueItem): string {
  return reviewFacing(item.source, item.state, english.value)
}
function stageLabel(state: string): string {
  return stageFacing(state, english.value)
}

const surface = computed(() => learnSurface(contentCode.value))
const publishedContent = computed(() => accessibleShelf(catalog.value))
const subjects = computed(() => subjectsIn(publishedContent.value))
const pickedSubject = ref<CourseSubject | ''>('')
/** A subject that left the catalog no longer filters. */
const subject = computed(() => pickedSubject.value && subjects.value.includes(pickedSubject.value) ? pickedSubject.value : '')
const visibleContent = computed(() => matchShelf(subject.value ? publishedContent.value.filter((item) => courseSubject(item) === subject.value) : publishedContent.value, courseQuery.value))
const contentSubject = computed(() => content.value ? courseSubject(content.value) : 'course')
const shelfKind = computed((): LearnShelfKind => classifyLearnShelf({
  denied: catalogPhase.value === 'denial',
  offline: catalogPhase.value === 'error',
  unavailable: catalogPhase.value === 'unavailable',
  accessibleCount: publishedContent.value.length,
  matchCount: visibleContent.value.length,
}))
const releaseNote = computed(() => shelfNote(publishedContent.value))
const showResultCount = computed(() => Boolean(courseQuery.value.trim()) && (shelfKind.value === 'results' || shelfKind.value === 'no-matches'))
const units = computed(() => content.value ? learnerUnits(content.value.items) : [])
const contentMeta = computed(() => content.value ? contentMetaLabel(content.value.contentLocale, content.value.contentType, english.value) : '')
const reviewCountKnown = computed(() => ['ready', 'empty', 'partial', 'success'].includes(learning.state))
const reviewRows = computed(() => reviewCountKnown.value ? learning.queue.slice(0, 4) : [])
const reviewNotice = computed(() => {
  if (reviewCountKnown.value || learning.state === 'idle' || learning.state === 'loading') return null
  return learning.lastError || (learning.state === 'permission' ? learnT('shelfDenial') : learnT('contentError'))
})
const historySummary = computed(() => {
  const done = learning.history.filter((row) => row.disposition !== 'DEFERRED').length
  const deferred = learning.history.length - done
  return deferred ? learnT('historyDeferred', { done, deferred }) : learnT('historyDone', { done })
})
/** The review card is only there when it has something to say. */
const hasReview = computed(() => learning.queue.length > 0 || learning.history.length > 0 || Boolean(reviewNotice.value || reviewFailureCopy(learning.lastError)))
const reviewTitle = computed(() => reviewCountKnown.value ? learnT('reviewCount', { count: learning.queue.length }) : learnT('reviewHeading'))
const pinnedVersion = computed(() => {
  if (!taskId.value) return null
  const task = store.home?.tasks.find((item) => item.id === taskId.value)
  return typeof task?.contentVersionPin === 'number' ? task.contentVersionPin : null
})

function takeIntent(): { contentCode: string; taskId: string } | null {
  const pending = consumePendingNavigationQuery('/pages/learn/learn')
  if (pending.contentCode) {
    initialConsumed = true
    return { contentCode: pending.contentCode, taskId: pending.taskId ?? '' }
  }
  if (initialConsumed) return null
  if (initialIntent) {
    initialConsumed = true
    return initialIntent
  }
  const code = hashContentCode()
  if (!code) return null
  initialConsumed = true
  return { contentCode: code, taskId: hashQueryValue('taskId') }
}
function catalogCard(code: string): MobileContentCard | undefined {
  return catalog.value.find((item) => item.contentCode === code)
}
async function loadShelf(): Promise<void> {
  if (!pageVisible.value || !gateReady.value || !onLearnRoute()) return
  const token = ++shelfSeq
  const epoch = pageEpoch
  const owner = currentOwner()
  const current = (): boolean => pageVisible.value && gateReady.value && onLearnRoute() && token === shelfSeq && epoch === pageEpoch && owner !== '' && owner === currentOwner()
  // What this person's home page already read shows at once and is read again behind the page.
  if (store.home && (store.homeStatus === 'ready' || store.homeStatus === 'empty')) {
    catalog.value = store.home.content
    catalogPhase.value = 'ready'
    if (!await store.refreshHome() && current()) refreshFailed()
  } else {
    catalogPhase.value = 'loading'
    await store.loadHome()
  }
  if (!current()) return
  if (store.homeStatus === 'forbidden') {
    catalog.value = []
    catalogPhase.value = 'denial'
    return
  }
  if (store.homeStatus === 'offline' || store.homeStatus === 'error') {
    catalog.value = []
    catalogPhase.value = 'error'
    return
  }
  const remote = store.home
  if (store.homeStatus === 'unavailable' || remote?.contentStatus === 'UNAVAILABLE') {
    catalog.value = []
    catalogPhase.value = 'unavailable'
    return
  }
  catalog.value = remote?.content ?? []
  catalogPhase.value = 'ready'
}
/** Keeps the list on screen while it refreshes. */
async function pullPage(): Promise<boolean> {
  if (catalogPhase.value !== 'ready' || !currentOwner()) { await syncPage(); return true }
  const owner = currentOwner()
  const refreshed = await store.refreshHome()
  if (owner !== currentOwner() || !onLearnRoute()) return true
  if (store.homeStatus === 'ready' || store.homeStatus === 'empty') catalog.value = store.home?.content ?? []
  else await loadShelf()
  return refreshed
}
async function loadContent(code: string, force = false): Promise<void> {
  const normalized = code.trim()
  if (!normalized) return
  if (!force && normalized === loadedContentCode && contentState.value === 'ready' && content.value?.contentCode === normalized) return
  const token = ++readSeq
  const epoch = pageEpoch
  const owner = currentOwner()
  const current = (): boolean => pageVisible.value && gateReady.value && onLearnRoute() && token === readSeq && epoch === pageEpoch && owner !== '' && owner === currentOwner()
  const keep = contentState.value === 'ready' && content.value?.contentCode === normalized
  contentCode.value = normalized
  if (!keep) content.value = null
  contentError.value = null
  const known = catalogCard(normalized)
  if (known && (rightsBlocked(known.availability) || !isAccessibleContent(known))) {
    content.value = null
    contentState.value = 'rights'
    loadedContentCode = ''
    return
  }
  if (!keep) contentState.value = 'loading'
  try {
    const detail = await mobileLearnerContentApi.readContent(normalized)
    if (!current()) return
    const pin = pinnedVersion.value
    if (versionBlocked(pin, detail.contentVersionId)) {
      content.value = null
      loadedContentCode = ''
      contentState.value = 'version'
      return
    }
    const afterRead = catalogCard(detail.contentCode || normalized)
    if (afterRead && rightsBlocked(afterRead.availability)) {
      content.value = null
      loadedContentCode = ''
      contentState.value = 'rights'
      return
    }
    content.value = detail
    loadedContentCode = detail.contentCode || normalized
    contentState.value = 'ready'
  } catch (error) {
    if (!current()) return
    content.value = null
    loadedContentCode = ''
    const status = error instanceof MobileApiError ? error.status : 0
    contentState.value = readStatusKind(status) ?? 'error'
    contentError.value = error instanceof Error ? error.message : null
  }
}
function applyIntent(intent: { contentCode: string; taskId: string }): void {
  // taskId belongs to this intent only; a new course without a task clears it.
  taskId.value = intent.taskId || ''
  void loadContent(intent.contentCode, true)
}
function openCourse(code: string): void {
  if (!pageVisible.value || !gateReady.value || !onLearnRoute()) return
  const card = publishedContent.value.find((item) => item.contentCode === code)
  if (!card) return
  initialConsumed = true
  initialIntent = null
  courseQuery.value = ''
  applyIntent({ contentCode: card.contentCode, taskId: '' })
}
function returnToShelf(): void {
  readSeq += 1
  initialConsumed = true
  initialIntent = null
  contentCode.value = ''
  taskId.value = ''
  content.value = null
  loadedContentCode = ''
  contentState.value = 'idle'
  contentError.value = null
  if (typeof window === 'undefined') return
  const hash = window.location.hash
  const path = hash.split('?')[0]
  if (hash !== path) window.location.hash = path
}
/** The back button of a course goes to the list, which is on the same page. */
function leaveDetail(): boolean {
  returnToShelf()
  return true
}
function onCourseInput(event: unknown): void {
  const detail = (event as { detail?: { value?: unknown } } | null)?.detail
  courseQuery.value = typeof detail?.value === 'string' ? detail.value : ''
}
function clearSearch(): void {
  courseQuery.value = ''
}
function failClosed(): void {
  if (!pageVisible.value) return
  gateReady.value = false
  content.value = null
  contentState.value = 'error'
  contentError.value = null
}
function startSync(): void {
  void syncPage().catch(() => { failClosed() })
}
async function syncPage(): Promise<void> {
  if (!pageVisible.value) return
  const attempt = ++activeSync
  const epoch = ++pageEpoch
  gateReady.value = false
  readSeq += 1
  shelfSeq += 1
  let allowed = false
  try {
    await session.restore()
    if (!pageVisible.value || attempt !== activeSync || epoch !== pageEpoch || !onLearnRoute()) return
    // Login, return path, and duplicate navigation belong to the shared gate.
    allowed = await ensureMobilePageAccess('/pages/learn/learn')
  } catch {
    if (pageVisible.value && attempt === activeSync && epoch === pageEpoch) failClosed()
    return
  }
  if (!pageVisible.value || attempt !== activeSync || epoch !== pageEpoch || !onLearnRoute()) return
  if (!allowed) {
    if (session.isAuthenticated) failClosed()
    return
  }
  if (!currentOwner()) return
  gateReady.value = true
  // #ifdef H5
  if (outlineOwner.value) return
  // #endif
  await loadShelf()
  if (!pageVisible.value || attempt !== activeSync || epoch !== pageEpoch || !onLearnRoute()) return
  const intent = takeIntent()
  if (intent?.contentCode) applyIntent(intent)
  else if (contentCode.value) void loadContent(contentCode.value, true)
  if (pageVisible.value && onLearnRoute()) void learning.load()
}
function invalidateOwner(): void {
  pageEpoch += 1
  activeSync += 1
  readSeq += 1
  shelfSeq += 1
  gateReady.value = false
  content.value = null
  contentState.value = 'idle'
  contentError.value = null
  contentCode.value = ''
  taskId.value = ''
  loadedContentCode = ''
  catalog.value = []
  catalogPhase.value = 'idle'
  courseQuery.value = ''
}
onLoad((options) => {
  // #ifdef H5
  outlineRequested.value = options?.localOutline === '1' || hashQueryValue('localOutline') === '1'
  // #endif
  if (initialConsumed) return
  const optionCode = typeof options?.contentCode === 'string' ? options.contentCode.trim() : ''
  if (optionCode) {
    initialIntent = { contentCode: optionCode, taskId: typeof options?.taskId === 'string' ? options.taskId : '' }
    contentCode.value = optionCode
    taskId.value = initialIntent.taskId
  }
})
if (!contentCode.value) {
  const hashed = hashContentCode()
  if (hashed) {
    contentCode.value = hashed
    taskId.value = hashQueryValue('taskId')
  }
}
onShow(() => { pageVisible.value = true; startSync() })
onHide(() => {
  pageVisible.value = false
  gateReady.value = false
  pageEpoch += 1
  activeSync += 1
  readSeq += 1
  shelfSeq += 1
})
onBeforeUnmount(() => {
  pageVisible.value = false
  gateReady.value = false
  pageEpoch += 1
  activeSync += 1
  readSeq += 1
  shelfSeq += 1
})
watch(() => session.identityRevision, () => {
  const subject = session.verifiedSubject
  const switched = Boolean(subject && lastOwnerSubject && subject !== lastOwnerSubject)
  if (subject) lastOwnerSubject = subject
  // A real account change must not replay the previous owner's initial intent
  // or taskId. A restoring session may briefly null the subject; keep the
  // first-load intent until the page gate resolves it.
  if (switched || (subject === null && session.status !== 'restoring')) {
    initialIntent = null
    initialConsumed = true
    taskId.value = ''
  }
  invalidateOwner()
  if (pageVisible.value) startSync()
}, { flush: 'sync' })
</script>

<template>
  <view
    id="learn-shell"
    class="yx-page learn-shell"
    :class="themeClass"
    :style="experienceStyle"
    :data-motion="experienceMotion"
    :data-resolved-theme="theme"
    :data-learn-surface="surface"
    :data-shelf-state="surface === 'shelf' ? shelfKind : undefined"
  >
    <!-- #ifdef H5 -->
    <LocalOutline v-if="outlineOwner" :key="session.identityRevision" />
    <!-- #endif -->
    <PageGestures v-if="!showOutline" :refresh="pullPage" />
    <view v-if="!showOutline" class="learn-canvas">
      <MobilePageHeader v-if="surface === 'detail'" page="learn-detail" :title="learnT('title')" :show-settings="false" :on-back="leaveDetail" />
      <MobilePageHeader v-else page="learn" :title="learnT('title')" :show-settings="false" />

      <view v-if="surface === 'shelf'" class="learn-shelf tab-body" data-learn-shelf>
        <view v-if="catalogPhase === 'loading' || catalogPhase === 'idle'"><SkeletonScreen :label="learnT('loading')" /></view>
        <view v-else-if="shelfKind === 'denial'" class="learn-card star-state" role="alert">
          <StarArt name="lock" :size="132" live />
          <text class="learn-state-title">{{ learnT('explore') }}</text>
          <text>{{ learnT('shelfDenial') }}</text>
        </view>
        <view v-else-if="shelfKind === 'error'" class="learn-card star-state" role="alert">
          <StarArt name="alert" :size="132" live />
          <text class="learn-state-title">{{ learnT('explore') }}</text>
          <text>{{ learnT('shelfError') }}</text>
          <button tabindex="0" role="button" type="button" class="learn-primary" @click="startSync"><AppIcon name="refresh" :size="18" />{{ learnT('retry') }}</button>
        </view>
        <view v-else-if="shelfKind === 'unavailable'" class="learn-card star-state" role="alert">
          <StarArt name="alert" :size="132" live />
          <text class="learn-state-title">{{ learnT('explore') }}</text>
          <text>{{ learnT('shelfUnavailable') }}</text>
          <button tabindex="0" role="button" type="button" class="learn-primary" @click="startSync"><AppIcon name="refresh" :size="18" />{{ learnT('retry') }}</button>
        </view>
        <template v-else>
          <view class="learn-search">
            <AppIcon name="search" :size="18" />
            <input
              class="learn-search-input" :ref="field => labelField(field, learnT('searchLabel'))"
              type="search"
              data-learn-query
              :value="courseQuery"
              :aria-label="learnT('searchLabel')"
              :placeholder="learnT('searchPlaceholder')"
              placeholder-style="color: var(--yx-text-secondary); opacity: 1; font-family: inherit; font-size: inherit; font-weight: inherit;"
              confirm-type="search"
              @input="onCourseInput"
              @confirm="hideKeyboard"
            />
            <button v-if="courseQuery" tabindex="0" role="button" type="button" class="learn-search-clear" :aria-label="learnT('searchClear')" @click="clearSearch"><AppIcon name="x" :size="16" /></button>
          </view>
          <StudyEntry v-if="!courseQuery" kind="reading" look="hero" @progress="progress=$event" />
          <view v-if="subjects.length > 1" class="star-chips" role="group" :aria-label="learnT('featuredHeading')">
            <button tabindex="0" role="button" type="button" class="star-chip star-tone--violet" data-subject="all" :aria-pressed="!subject" @click="pickedSubject = ''">{{ mobileT('subjects.all') }}</button>
            <button v-for="name in subjects" :key="name" tabindex="0" role="button" type="button" class="star-chip" :class="`star-tone--${SPOTS[name].tone}`" :data-subject="name" :aria-pressed="subject === name" @click="pickedSubject = subject === name ? '' : name"><AppIcon :name="SPOTS[name].icon" :size="17" />{{ mobileT(`subjects.${name}`) }}</button>
          </view>
          <view v-if="shelfKind !== 'results'" class="learn-card learn-explore" role="status">
            <StarArt name="empty" :size="132" live />
            <text class="learn-copy">{{ shelfKind === 'no-matches' ? learnT('noMatches') : learnT('catalogEmpty') }}</text>
            <button v-if="shelfKind === 'no-matches'" tabindex="0" role="button" type="button" class="learn-secondary" @click="clearSearch"><AppIcon name="x" :size="18" />{{ learnT('searchClear') }}</button>
          </view>
          <text v-if="showResultCount" class="learn-count">{{ learnT('resultCount', { count: visibleContent.length, total: publishedContent.length }) }}</text>
          <text v-if="releaseNote" class="learn-note">{{ releaseNote }}</text>

          <view v-if="shelfKind === 'results'" class="learn-shelf-section">
            <view class="star-head">
              <text class="star-head__title" role="heading" aria-level="2">{{ learnT('featuredHeading') }}</text>
              <text class="star-head__count">{{ learnT('featuredCount', { count: visibleContent.length }) }}</text>
            </view>
            <view class="star-list star-list--long">
              <CourseRow
                v-for="item in visibleContent" :key="item.contentCode" :item="item"
                :note="progress && progress.code === item.contentCode && progress.version === item.contentVersionId ? progress.label : ''"
                :data-book-progress="progress && progress.code === item.contentCode && progress.version === item.contentVersionId ? '' : undefined" @open="openCourse"
              />
            </view>
          </view>

          <view class="learn-practice">
            <view class="star-head"><text class="star-head__title" role="heading" aria-level="2">{{ learnT('practiceTitle') }}</text></view>
            <view class="star-list">
              <StarRow v-for="item in PRACTICE" :key="item.key" :name="item.name" :title="mobileT(`subjects.${item.name}`)" :data-practice="item.key" @open="open(item.path)" />
            </view>
          </view>
        </template>
      </view>

      <view v-else class="learn-detail ios-appear" data-learn-detail>
        <view v-if="contentState === 'loading' || contentState === 'idle' || (!gateReady && !content && contentState !== 'error' && contentState !== 'auth' && contentState !== 'denial')"><SkeletonScreen kind="detail" :label="learnT('detailLoading')" /></view>
        <view v-else-if="contentState === 'auth'" class="learn-card star-state" role="alert">
          <StarArt name="lock" :size="132" live />
          <text>{{ learnT('contentAuth') }}</text>
        </view>
        <view v-else-if="contentState === 'denial'" class="learn-card star-state" role="alert">
          <StarArt name="lock" :size="132" live />
          <text>{{ learnT('contentDenial') }}</text>
        </view>
        <view v-else-if="contentState === 'rights'" class="learn-card star-state" role="alert">
          <StarArt name="lock" :size="132" live />
          <text>{{ learnT('contentRights') }}</text>
          <text v-if="catalogCard(contentCode)">{{ mobileT(`availability.${catalogCard(contentCode)?.availability}`) }}</text>
        </view>
        <view v-else-if="contentState === 'version'" class="learn-card star-state" role="alert">
          <StarArt name="alert" :size="132" live />
          <text>{{ learnT('contentVersion') }}</text>
          <button tabindex="0" role="button" type="button" class="learn-primary" @click="startSync"><AppIcon name="refresh" :size="18" />{{ learnT('retry') }}</button>
        </view>
        <view v-else-if="contentState === 'unavailable'" class="learn-card star-state" role="alert">
          <StarArt name="alert" :size="132" live />
          <text>{{ contentError || learnT('contentError') }}</text>
          <button tabindex="0" role="button" type="button" class="learn-primary" @click="startSync"><AppIcon name="refresh" :size="18" />{{ learnT('retry') }}</button>
        </view>
        <view v-else-if="contentState === 'error'" class="learn-card star-state" role="alert">
          <StarArt name="alert" :size="132" live />
          <text>{{ contentError || learnT('contentError') }}</text>
          <button tabindex="0" role="button" type="button" class="learn-primary" @click="startSync"><AppIcon name="refresh" :size="18" />{{ learnT('retry') }}</button>
        </view>
        <template v-else-if="content">
          <view class="learn-hero star-hero" :class="`star-tone--${SPOTS[contentSubject].tone}`">
            <StarSky :tone="SPOTS[contentSubject].tone" />
            <view class="learn-hero-copy">
              <text v-if="contentMeta" class="learn-hero-meta">{{ contentMeta }}</text>
              <text class="learn-hero-title" role="heading" aria-level="2">{{ content.title }}</text>
              <text v-if="content.summary" class="learn-hero-summary">{{ content.summary }}</text>
              <text v-if="units.length" class="learn-hero-count">{{ learnT('unitCount', { count: units.length }) }}</text>
            </view>
            <StarArt :name="contentSubject" :size="104" live />
          </view>
          <view class="learn-card learn-units">
            <view class="learn-section-head">
              <text class="learn-section-title" role="heading" aria-level="2">{{ learnT('units') }}</text>
              <text v-if="units.length" class="learn-section-count">{{ units.length }}</text>
            </view>
            <view v-for="unit in units" :key="unit.itemId" class="learn-unit">
              <view class="ios-tile" :class="`ios-tile--${SPOTS[contentSubject].tone}`" aria-hidden="true"><AppIcon :name="SPOTS[contentSubject].icon" :size="20" /></view>
              <text class="learn-unit-text">{{ unit.text }}</text>
            </view>
            <text v-if="!units.length" class="learn-copy">{{ learnT('noUnits') }}</text>
          </view>
        </template>

        <view v-if="hasReview" class="learn-card review-card" :data-stage-projection="learning.projectionVersion || STAGE_PROJECTION">
          <text class="learn-section-title" role="heading" aria-level="2">{{ reviewTitle }}</text>
          <text v-if="learning.queue.length === 0 && learning.state !== 'loading'" class="learn-copy" data-review-empty>{{ learning.emptyCopy || reviewEmpty(learning.state === 'error' || learning.state === 'offline', true, false).copy }}</text>
          <text v-if="learning.queue[0]" class="learn-copy" data-stage>{{ stageLabel(learning.queue[0].state) }}</text>
          <text v-if="learning.history.length" class="learn-copy" data-review-history>{{ historySummary }}</text>
          <text v-if="reviewFailureCopy(learning.lastError)" class="learn-copy" data-review-illegal>{{ reviewFailureCopy(learning.lastError) }}</text>
          <template v-else-if="reviewNotice">
            <text class="learn-alert" role="alert">{{ reviewFailureCopy(learning.lastError) || reviewNotice }}</text>
            <button v-if="learning.state !== 'permission' && learning.state !== 'recovery'" tabindex="0" role="button" type="button" class="learn-secondary" @click="learning.load()"><AppIcon name="refresh" :size="18" />{{ learnT('retry') }}</button>
          </template>
          <view v-for="item in reviewRows" :key="item.queueItemId" class="learn-review-row">
            <text class="learn-row-title">{{ reviewLabel(item) }}</text>
            <button tabindex="0" role="button" type="button" class="learn-secondary" :disabled="learning.busyItemId === item.queueItemId" :aria-disabled="learning.busyItemId === item.queueItemId" @click="reviewAction(item)">{{ reviewActionLabel(item) }}</button>
            <text v-if="!item.completable" class="learn-copy" data-review-reason>{{ reviewReason(item) }}</text>
          </view>
        </view>
      </view>
    </view>
    <GlassTabBar :active="2" />
  </view>
</template>

<style scoped>
#learn-shell {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: none;
  min-height: 100vh;
  margin: 0;
  padding: 0;
  overflow-x: clip;
  background-color: var(--yx-r4-page-color, var(--yx-surface-page));
  background-image: var(--yx-r4-home-image, var(--yx-r4-page-image, none));
  background-repeat: no-repeat;
  background-size: cover;
  color: var(--yx-r4-ink, var(--yx-text-primary));
  font-family: var(--v2-font);
  line-height: 1.5;
  overflow-wrap: anywhere;
}
#learn-shell * { box-sizing: border-box; }
#learn-shell button:where(:not(.star-row, .star-chip, .star-hero)),
#learn-shell input {
  min-width: 0;
  margin: 0;
  border: 0;
  font: inherit;
  line-height: inherit;
}
#learn-shell button:where(:not(.star-row, .star-chip, .star-hero)) { background: transparent; color: inherit; text-align: left; white-space: normal; }
#learn-shell button::after { border: 0; }
#learn-shell button:focus-visible,
#learn-shell input:focus-visible { outline: none; box-shadow: var(--v2-focus); }
#learn-shell button[disabled] { cursor: default; opacity: .72; }
.learn-canvas {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding: calc(4px + var(--ios-top)) 18px calc(28px + max(var(--window-bottom, 0px), env(safe-area-inset-bottom)));
}
.learn-subtitle,
.learn-copy,
.learn-count,
.learn-row-desc,
.learn-hero-summary,
.learn-hero-count { display: block; color: var(--yx-r4-muted, var(--yx-text-secondary)); font-size: 14px; line-height: 1.5; }
.learn-card,
.learn-list-card,
.learn-hero {
  min-width: 0;
  margin-bottom: 16px;
  padding: 16px;
  border: 1px solid var(--yx-r4-glass-border, var(--yx-border));
  border-radius: 20px;
  background: var(--yx-r4-glass, var(--yx-surface-card));
  box-shadow: var(--yx-r4-shadow-card, var(--yx-shadow));
  backdrop-filter: blur(var(--yx-r4-blur, 0px));
  -webkit-backdrop-filter: blur(var(--yx-r4-blur, 0px));
}
.learn-explore { display: grid; justify-items: center; gap: 10px; text-align: center; }
.learn-explore .learn-copy,
.learn-explore .learn-state-title { text-align: center; }
.learn-state-title,
.learn-section-title,
.learn-row-title,
.learn-hero-title { display: block; color: var(--yx-r4-ink, var(--yx-text-primary)); font-weight: 700; overflow-wrap: anywhere; }
.learn-state-title,
.learn-section-title,
.learn-hero-title { font-size: 17px; line-height: 24px; }
.learn-row-title { font-size: 16px; line-height: 22px; font-weight: 600; }
.learn-primary,
.learn-secondary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 48px;
  padding: 12px 16px;
  border-radius: 999px;
  text-align: center;
  font-weight: 700;
}
#learn-shell .learn-primary {
  width: 100%;
  min-height: 48px;
  padding: 14px 20px;
  border-radius: 14px;
  background-color: var(--yx-r4-cta-color, var(--yx-brand));
  background-image: var(--yx-r4-cta-image, var(--closed-cta-background));
  box-shadow: var(--yx-r4-shadow-cta, var(--closed-cta-shadow));
  color: var(--yx-r4-on-cta, var(--yx-on-brand));
  font-size: 16px;
  text-align: center;
}
#learn-shell .learn-secondary {
  width: auto;
  background: var(--yx-brand-soft, var(--v2-soft));
  color: var(--yx-r4-brand, var(--yx-brand));
  text-align: center;
}
.learn-search { display: flex; align-items: center; gap: 8px; min-height: 46px; margin-bottom: 14px; padding: 0 4px 0 14px; border: 1px solid var(--ios-edge); border-radius: 23px; background: var(--ios-card); color: var(--yx-text-secondary); }
#learn-shell .learn-search-input { flex: 1 1 auto; height: 44px; min-height: 44px; background: transparent; color: var(--yx-text-primary); font-size: 16px; }
#learn-shell .learn-search-input:focus-visible { box-shadow: none; }
.learn-search:focus-within { border-color: var(--ios-accent); }
.learn-search-clear { display: flex; flex: 0 0 38px; align-items: center; justify-content: center; height: 44px; }
.learn-section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.learn-section-count { flex: 0 0 auto; color: var(--yx-r4-muted, var(--yx-text-secondary)); font-size: 14px; }
.learn-unit,
.learn-review-row { position: relative; display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; padding: 10px 0; }
.learn-unit + .learn-unit::before,
.learn-review-row::before { content: ""; position: absolute; top: 0; right: 0; left: 48px; height: 1px; background: var(--ios-line); transform: scaleY(.5); }
.learn-review-row::before { left: 0; }
.learn-chevron { flex: none; color: var(--yx-text-secondary); opacity: .6; }
.learn-shelf-section { margin-bottom: 18px; }
.learn-row-copy { flex: 1 1 auto; min-width: 0; }
#learn-shell .learn-hero { display: flex; align-items: center; gap: 10px; padding: 20px 10px 20px 20px; }
.learn-hero-copy { flex: 1 1 auto; min-width: 0; }
.learn-hero-meta, .learn-hero-count { display: block; color: var(--yx-r4-muted, var(--yx-text-secondary)); font-size: 13px; line-height: 18px; }
.learn-hero-title { margin: 2px 0 4px; font-size: 20px; line-height: 28px; }
.learn-units { padding-top: 8px; padding-bottom: 8px; }
.learn-unit-text { flex: 1 1 auto; min-width: 0; color: var(--yx-r4-ink, var(--yx-text-primary)); font-size: 15px; line-height: 22px; font-weight: 700; }
.learn-review-row { flex-wrap: wrap; }
.learn-review-row .learn-row-title { flex: 1 1 auto; }
.learn-alert { display: block; color: var(--v2-danger, var(--yx-danger)); }
.learn-internal { display: none !important; }
#learn-shell[data-resolved-theme="high-contrast"] .learn-card,
#learn-shell[data-resolved-theme="high-contrast"] .learn-list-card,
#learn-shell[data-resolved-theme="high-contrast"] .learn-hero,
#learn-shell[data-resolved-theme="high-contrast"] .learn-unit,
#learn-shell[data-resolved-theme="high-contrast"] .learn-tile,
#learn-shell[data-resolved-theme="high-contrast"] .learn-tile-well,
#learn-shell[data-resolved-theme="high-contrast"] .learn-unit-well,
#learn-shell[data-resolved-theme="high-contrast"] .learn-primary { border: 2px solid var(--v2-ink); }
@media (max-width: 360px) {
  .learn-tiles { gap: 8px; }
  #learn-shell .learn-tile { font-size: 12px; }
}
@media (min-width: 768px) {
  .learn-canvas { max-width: 720px; padding-right: 32px; padding-left: 32px; }
  .learn-list-card .learn-row { min-height: 72px; }
}
</style>
