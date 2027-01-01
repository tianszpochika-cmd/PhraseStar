<script setup lang="ts">
import AppIcon from '../../components/AppIcon.vue'
import StarBurst from '../../components/StarBurst.vue'
import StarArt from '../../components/StarArt.vue'
import { useNotice } from '../../platform/notice'
import { refreshFailed } from '../../platform/touch'
import SkeletonScreen from '../../components/SkeletonScreen.vue'
import StudyEntry from '../../components/StudyEntry.vue';
// #ifdef H5
import LocalSrsSignal from '../../components/LocalSrsSignal.vue'
// #endif
import { computed, onUnmounted, ref, watch } from 'vue'
import { onHide, onShow, onLoad } from '@dcloudio/uni-app'
import { interpolate } from '@englishflow/i18n'
import { budgetSummary, estimateLabel } from '../../../../../packages/domain/src/local-practice/daily-budget'
import PageGestures from '../../components/PageGestures.vue'
import MobilePageHeader from '../../components/MobilePageHeader.vue'
import LearningPracticePanel from '../../components/b10/LearningPracticePanel.vue'
import { mobileT, useMobileExperience } from '../../platform/experience'
import { getUniRuntime, openUniPage } from '../../platform/uni-runtime'
import { ensureMobilePageAccess } from '../../auth/navigation'
import type { MobileTask } from '../../domain/learner-content'
import { arrangementLabel, emptyStateView, firstLearningGuideCopy, readableDueItems, type EmptyStateView } from '../../domain/plan-today'
import { useLearnerContentStore } from '../../stores/learner-content'
import { useSessionStore } from '../../stores/session'
import {
  TODAY_ASSETS,
  canLaunchTask,
  confirmedDeferredCount,
  continueTask,
  emptyMessageKey,
  frameAssets,
  launchUrl,
  progressFacts,
  routeStillToday,
  taskCopyKey,
  taskIconSrc,
  todayVisual,
  visualDesign,
} from './today-view'

const { experienceStyle, experienceMotion } = useMobileExperience()
const store = useLearnerContentStore()
useNotice(() => store.planNotice, 'info')
const session = useSessionStore()
const practiceTaskId = ref('')
let panelRevision = 0
watch(practiceTaskId, () => { panelRevision += 1 }, {flush:'sync'})
function practiceSaved(): void {
  // Settlement starts a newer read. An earlier page-entry refresh must not
  // dismiss this feedback while its explanation is still on the way.
  panelRevision += 1
  void store.refreshPlanQueue()
}
let requestedTask=''
if(typeof onLoad==='function')onLoad((params)=>{requestedTask=typeof params?.practice==='string'?params.practice:''})
let pageEpoch = 0
let visible = false
const reviewVisible = ref(false)
let activeEntry: { epoch: number; promise: Promise<void> } | null = null

function todayT(key: string, values?: Record<string, unknown>): string {
  const message = mobileT(`todayPage.${key}`)
  return values ? interpolate(message, values) : message
}

const dueRows = computed(() => {
  if (store.planQueueStatus !== 'ready') return []
  if (store.planQueue?.emptyReason !== 'READY') return []
  const rows = readableDueItems(store.planQueue?.arrangements)
  return (store.home?.tasks.length ?? 0) > 0 ? rows.filter(item => item.practiceTaskId) : rows
})
const nextPractice = computed(() => dueRows.value.find(item => item.practiceTaskId && item.practiceTaskId !== practiceTaskId.value)?.practiceTaskId ?? '')
const newStudy = computed(() => new Map(store.planQueue?.arrangements.map(item => [item.durableItemId, item.newStudy] as const)))
function budgetText(key: string, params?: Record<string,number>): string {
  return interpolate(mobileT('verifiedPractice.' + key),params ?? {})
}
const budgetLines = computed(() => budgetSummary(store.planQueueStatus === 'ready' ? store.planQueue?.dailyBudget : undefined,budgetText))
function newStudyTitle(key: string): string {
  const label = mobileT('verifiedPractice.' + key)
  if (label && label !== 'mobile.verifiedPractice.' + key) return label
  // A running H5 shell can still hold the translation bundle from before a hot update.
  const fallback = key === 'newWord' ? 'VOCAB' : key === 'newGrammar' ? 'GRAMMAR' : key === 'newReading' ? 'READING' : 'today'
  return mobileT('verifiedPractice.' + fallback)
}
function practiceTitle(id: string): string {
  const stage = store.planQueue?.arrangements.find(item => item.durableItemId === id)?.repairStage
  if (stage) return mobileT('verifiedPractice.verify' + stage)
  const key = newStudy.value.get(id)
  return key ? newStudyTitle(key) : todayT('dueItemTitle')
}
const visual = computed(() => todayVisual({
  homeStatus: store.homeStatus,
  planStatus: store.planQueueStatus,
  taskCount: (store.home?.tasks.length ?? 0) + dueRows.value.length,
  emptyReason: store.planQueue?.emptyReason ?? null,
}))
const design = computed(() => visualDesign(visual.value))
const frame = computed(() => frameAssets(visual.value))
const measured = computed(() => progressFacts(store.home))
const deferredCount = computed(() => confirmedDeferredCount(store.planQueueStatus, store.planQueue?.deferredCount))
const summary = computed(() => {
  const parts: string[] = []
  if (measured.value) parts.push(todayT('remaining', { count: measured.value.remaining }))
  if (deferredCount.value !== null && deferredCount.value > 0) parts.push(todayT('deferred', { count: deferredCount.value }))
  return parts.join('；')
})
const message = computed(() => emptyMessageKey(visual.value))
const launchTask = computed(() => continueTask(store.home?.tasks ?? []))
const firstLearningCopy = computed(() => {
  const first = store.planQueue?.firstLearning
  return first?.guideVisible ? firstLearningGuideCopy(first.reason) : null
})
const planEmpty = computed((): EmptyStateView | null => {
  if ((store.home?.tasks.length ?? 0) > 0) return null
  if (store.planQueueStatus === 'error') return emptyStateView({ failed: true, reason: null, hasTasks: false })
  if (store.planQueueStatus !== 'ready' && store.planQueueStatus !== 'empty') return null
  return emptyStateView({ failed: false, reason: store.planQueue?.emptyReason ?? null, hasTasks: false })
})
const arrangementFacts = computed(() => {
  const shown = new Set(dueRows.value.map((item) => item.itemId))
  return (store.planQueue?.arrangements ?? []).filter((item) => {
    const id = item.durableItemId
    return !(item.serverArrangement === 'DUE' && typeof id === 'string' && shown.has(id))
  })
})
const showFacts = computed(() => visual.value === 'ready' || visual.value === 'no-plan' || visual.value === 'completed' || visual.value === 'no-content' || visual.value === 'no-due' || visual.value === 'no-tasks')
const visiblePlanFacts = computed(() => showFacts.value && (arrangementFacts.value.length > 0 || Boolean(firstLearningCopy.value)))

function leaveRoute(): boolean {
  if (routeStillToday()) return false
  visible = false
  pageEpoch += 1
  activeEntry = null
  return true
}

async function enterToday(runEpoch: number): Promise<void> {
  if (leaveRoute() || !visible || runEpoch !== pageEpoch) return
  if (activeEntry && activeEntry.epoch === runEpoch) return activeEntry.promise
  const cachedRevision = panelRevision
  const entry: { epoch: number; promise: Promise<void> } = {
    epoch: runEpoch,
    promise: (async () => {
      const allowed = await ensureMobilePageAccess('/pages/today/today')
      if (leaveRoute() || !visible || runEpoch !== pageEpoch) return
      if (!allowed) { practiceTaskId.value = ''; requestedTask = ''; return }
      // What was read before stays while it is read again. A first visit, or one after an error, starts over.
      const refreshed = await store.refreshHome()
      if (!visible || runEpoch !== pageEpoch || leaveRoute()) return
      if (!refreshed) { refreshFailed(); return }
      if (store.homeStatus === 'forbidden') { practiceTaskId.value = ''; requestedTask = ''; return }
      if (panelRevision !== cachedRevision) return
      // A cached tab can return after a different device finished this word.
      // Keep the panel (including a draft) only while its task is still due.
      const due = (target: string) => dueRows.value.some(r => r.practiceTaskId === target)
      if (practiceTaskId.value && (visual.value !== 'ready' || !due(practiceTaskId.value))) {
        practiceTaskId.value = ''
      }
      if (requestedTask && visual.value === 'ready' && due(requestedTask)) {
        practiceTaskId.value=requestedTask
        requestedTask=''
      }
    })(),
  }
  activeEntry = entry
  try {
    await entry.promise
  } finally {
    if (activeEntry === entry) activeEntry = null
  }
}

onShow(() => {
  visible = true
  reviewVisible.value = true
  const runEpoch = ++pageEpoch
  void enterToday(runEpoch)
})
onHide(() => {
  visible = false
  reviewVisible.value = false
  pageEpoch += 1
  activeEntry = null
})
onUnmounted(() => {
  visible = false
  pageEpoch += 1
  activeEntry = null
})
watch(() => session.verifiedSubject, (_subject, previous) => {
  if (previous) requestedTask = ''
}, { flush: 'sync' })
watch(() => session.identityRevision, () => {
  practiceTaskId.value = ''
  pageEpoch += 1
  activeEntry = null
  if (leaveRoute() || !visible) return
  void enterToday(pageEpoch)
}, { flush: 'sync' })

function openPlanEmpty(view: EmptyStateView): void {
  if (view.to === 'retry') { void store.loadHome(); return }
  if (view.to === 'onboarding') { openUniPage('/pages/onboarding/onboarding'); return }
  getUniRuntime().switchTab({ url: '/pages/home/home' })
}
function viewTask(task: MobileTask): void {
  const url = launchUrl(task)
  if (!url) return
  openUniPage(url)
}
function taskMeta(task: MobileTask): string {
  const key = taskCopyKey(task.status, task.minutes)
  return key.startsWith('meta') ? todayT(key, { count: task.minutes }) : todayT(key)
}
</script>

<template>
  <view class="today" :style="experienceStyle" :data-motion="experienceMotion" :data-visual="visual" :data-design="design" :data-algorithm-version="store.planQueue?.algorithmVersion || undefined">
    <PageGestures :refresh="store.refreshHome" />
    <view class="today-column">
      <view class="today-pad">
        <MobilePageHeader page="today" :title="todayT('navTitle')" :show-settings="false" />
        <!-- #ifdef H5 -->
        <LocalSrsSignal v-if="reviewVisible && !practiceTaskId && store.planQueueStatus==='ready'" />
        <!-- #endif -->
        <view v-if="budgetLines.length && !practiceTaskId" class="today-summary" data-daily-estimate>
          <text>{{ budgetLines[0] }}</text>
          <view v-for="line in budgetLines.slice(1)" :key="line" data-catch-up>{{ line }}</view>
        </view>
      <template v-if="!practiceTaskId"><StudyEntry kind="pending" /><StudyEntry kind="word" /></template>
        <text v-if="store.planQueueStatus === 'ready' && store.planQueue?.completedTodayCount !== undefined"
          class="today-summary" :data-completed-today="store.planQueue.completedTodayCount">{{ todayT('completedCount', { count: store.planQueue.completedTodayCount }) }}</text>
        <LearningPracticePanel v-if="practiceTaskId" :key="practiceTaskId" :kind="practiceTaskId.startsWith('ltask_due_') ? 'today' : 'repair'" :target-id="practiceTaskId"
          :has-next="!!nextPractice" @saved="practiceSaved" @next="practiceTaskId = nextPractice" @close="practiceTaskId = ''">
          <template v-if="store.planQueueStatus === 'ready'" #finished>
            <button v-if="launchTask" type="button" role="button" tabindex="0" class="today-cta today-finished" data-today-go-on
              @click="viewTask(launchTask)">{{ todayT('continueLabel', { title: launchTask.title }) }}<AppIcon name="arrow" :size="18" /></button>
            <button v-else type="button" role="button" tabindex="0" class="today-cta today-finished" data-today-finished
              @click="openUniPage('/pages/b10-report/b10-report?view=daily')">{{ todayT('openDaily') }}<AppIcon name="arrow" :size="18" /></button>
          </template>
        </LearningPracticePanel>
        <template v-else>
        <view v-if="visual === 'loading'" class="today-scroll"><SkeletonScreen :label="todayT('loading')" /></view>
        <view v-else-if="message && (visual === 'offline' || visual === 'error' || visual === 'forbidden' || visual === 'plan-failed')" class="today-scroll today-scroll--center">
          <view class="today-center">
            <view class="today-state" role="alert">
              <StarArt :name="visual === 'forbidden' ? 'lock' : 'alert'" :size="150" live />
              <text class="today-state-title">{{ todayT(message.title) }}</text>
              <text class="today-state-body">{{ todayT(message.body) }}</text>
            </view>
          </view>
        </view>
        <view v-else class="today-scroll" :class="{ 'today-scroll--center': visual !== 'ready' && visual !== 'no-tasks' }">
          <text v-if="visual === 'ready' && (store.home?.tasks.length ?? 0) > 0 && summary" class="today-summary">{{ summary }}</text>
          <view v-if="store.homeStatus === 'unavailable'" class="today-note unavailable" role="status">
            <text class="state-title">课程列表暂不可用</text>
            <text class="state-description">{{ todayT('catalogUnavailableBody') }}</text>
            <button tabindex="0" role="button" type="button" class="today-link" @click="store.loadHome()"><AppIcon name="refresh" :size="18" />{{ todayT('reload') }}</button>
          </view>
          <view v-if="visual === 'ready'" class="today-ready">
            <view v-if="(store.home?.tasks.length ?? 0) > 0 && measured" class="today-card today-progress">
              <view class="today-ring" :style="{ '--today-pct': String(measured.percent) }">
                <image class="today-ring-track" :src="TODAY_ASSETS.track" mode="aspectFit" aria-hidden="true" />
                <view class="today-ring-arc" aria-hidden="true"></view>
                <text class="today-ring-value">{{ measured.percent }}%</text>
              </view>
              <view class="today-progress-copy">
                <text class="today-card-title">{{ todayT('durationTitle') }}</text>
                <text class="today-card-meta">{{ todayT('durationMeta', { target: measured.target, done: measured.done }) }}</text>
              </view>
            </view>
            <view class="today-card">
              <view class="today-list-head">
                <text class="today-card-title">{{ todayT('listTitle') }}</text>
                <text class="today-count">{{ todayT('itemCount', { count: (store.home?.tasks.length ?? 0) + dueRows.length }) }}</text>
              </view>
              <template v-for="task in store.home?.tasks" :key="task.id">
                <button v-if="canLaunchTask(task)" tabindex="0" role="button" type="button" class="today-row" :data-task-id="task.id" @click="viewTask(task)">
                  <view class="today-tile"><image v-if="taskIconSrc(task.status)" class="today-tile-icon" :src="taskIconSrc(task.status) || ''" mode="aspectFit" aria-hidden="true" /></view>
                  <view class="today-row-copy"><text class="today-row-title">{{ task.title }}</text><text class="today-row-meta">{{ taskMeta(task) }}</text></view>
                  <image class="today-chev" :src="TODAY_ASSETS.chevR" mode="aspectFit" aria-hidden="true" />
                </button>
                <view v-else class="today-row" :data-task-id="task.id">
                  <view class="today-tile"><image v-if="taskIconSrc(task.status)" class="today-tile-icon" :src="taskIconSrc(task.status) || ''" mode="aspectFit" aria-hidden="true" /></view>
                  <view class="today-row-copy"><text class="today-row-title">{{ task.title }}</text><text class="today-row-meta">{{ taskMeta(task) }}</text></view>
                  <image v-if="task.status === 'COMPLETED'" class="today-check" :src="TODAY_ASSETS.check" mode="aspectFit" aria-hidden="true" />
                </view>
              </template>
              <template v-for="item in dueRows" :key="item.itemId">
                <button v-if="item.practiceTaskId" type="button" role="button" class="today-row" :data-due-item-id="item.itemId"
                  @click="practiceTaskId = item.practiceTaskId">
                  <view class="ios-tile ios-tile--orange" aria-hidden="true"><AppIcon :name="newStudy.get(item.itemId) ? 'pen' : 'refresh'" :size="20" /></view>
                  <view class="today-row-copy">
                    <text class="today-row-title">{{ practiceTitle(item.itemId) }}</text>
                    <text v-if="store.planQueue?.estimates?.[item.itemId]" class="today-row-meta" :data-estimate-item="item.itemId">{{ estimateLabel(store.planQueue.estimates[item.itemId],budgetText) }}</text>
                    <text v-else class="today-row-meta">{{ todayT('dueItemStart') }}</text>
                  </view>
                  <image class="today-chev" :src="TODAY_ASSETS.chevR" mode="aspectFit" aria-hidden="true" />
                </button>
                <view v-else class="today-row" :data-due-item-id="item.itemId">
                  <view class="ios-tile ios-tile--gray" aria-hidden="true"><AppIcon name="clock" :size="20" /></view>
                  <view class="today-row-copy"><text class="today-row-title">{{ todayT('dueItemTitle') }}</text><text class="today-row-meta">{{ todayT('dueItemMeta') }}</text></view>
                </view>
              </template>
            </view>
          </view>
          <view v-else-if="visual === 'no-tasks'" class="today-state">
            <StarArt name="day" :size="150" live />
            <view v-if="store.home && !store.home.tasks.length" class="empty">今天还没有安排任务。</view>
          </view>
          <view v-else-if="message" class="today-center">
            <view class="today-state" role="status">
              <view class="today-art"><StarArt :name="visual === 'completed' ? 'done' : 'day'" :size="168" live /><StarBurst v-if="visual === 'completed'" /></view>
              <text class="today-state-title">{{ todayT(message.title) }}</text>
              <text class="today-state-body">{{ todayT(message.body) }}</text>
            </view>
          </view>
          <view v-if="visiblePlanFacts" class="today-facts">
            <text v-if="deferredCount && !store.home?.tasks.length" data-arrangement class="today-fact">{{ todayT('deferred', { count: deferredCount }) }}</text>
            <template v-for="item in arrangementFacts" :key="item.itemId">
              <text v-if="item.arrangement !== 'DEFERRED'" data-arrangement class="today-fact">{{ item.newStudy ? newStudyTitle(item.newStudy) : arrangementLabel(item.arrangement, item.arrangementCopy) }}</text>
            </template>
            <text v-if="firstLearningCopy" class="today-fact" role="status">{{ firstLearningCopy }}</text>
          </view>
        </view>
        </template>
      </view>
      <template v-if="!practiceTaskId">
      <view v-if="message && (visual === 'offline' || visual === 'error' || visual === 'forbidden' || visual === 'plan-failed')" class="today-bar ios-bar">
        <button tabindex="0" role="button" type="button" class="today-cta" @click="store.loadHome()"><AppIcon name="refresh" :size="18" />{{ todayT(message.action) }}</button>
      </view>
      <view v-else-if="visual === 'ready' && launchTask" class="today-bar ios-bar">
        <button tabindex="0" role="button" type="button" class="today-cta" @click="viewTask(launchTask)">{{ todayT('continueLabel', { title: launchTask.title }) }}<AppIcon name="arrow" :size="18" /></button>
      </view>
      <view v-else-if="message && planEmpty" class="today-bar ios-bar">
        <button tabindex="0" role="button" type="button" class="today-cta" @click="openPlanEmpty(planEmpty)">{{ todayT(message.action) }}<AppIcon name="arrow" :size="18" /></button>
      </view>
      </template>
    </view>
  </view>
</template>

<style scoped>
.today { position: relative; display: flex; flex-direction: column; min-height: 100vh; min-height: 100dvh; overflow-x: clip; background: linear-gradient(180deg, var(--v2-soft), var(--v2-bg)); color: var(--v2-ink); font-family: var(--v2-font); }
.today-column { position: relative; display: flex; flex: 1 1 auto; flex-direction: column; width: 100%; min-height: 100vh; min-height: 100dvh; box-sizing: border-box; }
.today-pad { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; padding: calc(4px + var(--ios-top)) 18px 0; box-sizing: border-box; }
.today-scroll { display: flex; flex: 1 1 auto; flex-direction: column; gap: 16px; min-width: 0; padding-bottom: 24px; box-sizing: border-box; }
.today-scroll--center { padding-bottom: 0; }
.today-center { display: flex; flex: 1 1 auto; flex-direction: column; align-items: center; justify-content: center; width: 100%; min-width: 0; }
.today-ready { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.today-state { display: flex; flex-direction: column; align-items: center; width: 100%; padding: 24px 0; text-align: center; }
.today-art { position: relative; }
.today-badge { display: flex; align-items: center; justify-content: center; width: 96px; height: 96px; border-radius: 48px; background: var(--v2-soft); }
.today-badge-icon { width: 44px; height: 44px; }
.today-state-title, .today-state-body, .today-summary, .today-card-title, .today-card-meta, .today-row-title, .today-row-meta, .today-fact, .state-title, .state-description { display: block; overflow-wrap: anywhere; }
.today-state-title { margin-top: 16px; color: var(--v2-ink); font-size: 22px; font-weight: 700; line-height: 32px; }
.today-state-body, .state-description { margin-top: 8px; color: var(--v2-mut); font-size: 15px; line-height: 24px; }
.today-summary { color: var(--v2-mut); font-size: 14px; line-height: 22px; }
.today-note, .today-card { border: 1px solid var(--v2-line); border-radius: 24px; background: color-mix(in srgb, var(--v2-card) 82%, transparent); box-shadow: var(--v2-shadow); }
.today-note { display: grid; gap: 8px; padding: 16px 20px; }
.state-title { color: var(--v2-ink); font-weight: 700; }
.today-card { padding: 16px 20px; }
.today-progress { display: flex; align-items: center; gap: 16px; }
.today-ring { position: relative; width: 72px; height: 72px; flex: 0 0 72px; }
.today-ring-track, .today-ring-arc { position: absolute; inset: 0; width: 72px; height: 72px; }
.today-ring-arc { border-radius: 50%; background: conic-gradient(from -90deg, var(--v2-brand) calc(var(--today-pct) * 1%), transparent 0); mask: radial-gradient(farthest-side, transparent calc(100% - 5px), var(--v2-ink) 0); }
.today-ring-value { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--v2-ink); font-size: 17px; font-weight: 700; line-height: 22px; }
.today-progress-copy { min-width: 0; }
.today-card-title { color: var(--v2-ink); font-size: 18px; font-weight: 700; line-height: 26px; }
.today-card-meta, .today-count, .today-row-meta, .today-fact { color: var(--v2-mut); font-size: 14px; line-height: 22px; }
.today-list-head, .today-row { display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; }
.today-list-head { padding: 2px 0 8px; }
.today-count { margin-left: auto; font-size: 13px; line-height: 20px; }
.today-row::after { border: 0; }
.today-row + .today-row { border-top: 1px solid var(--v2-line); }
.today-row { min-height: 44px; padding: 10px 0; border: 0; border-radius: 0; background: transparent; color: inherit; text-align: left; }
.today-tile { display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; flex: 0 0 44px; border: 1px solid var(--v2-card); border-radius: 14px; background: var(--v2-soft); }
.today-tile-icon { width: 26px; height: 26px; }
.today-row-copy { flex: 1 1 auto; min-width: 0; }
.today-row-title { color: var(--v2-ink); font-size: 15px; font-weight: 700; line-height: 22px; }
.today-check { width: 14px; height: 14px; padding: 5px; border-radius: 12px; background: var(--v2-ok); box-sizing: content-box; }
.today-chev { width: 20px; height: 20px; flex: 0 0 20px; }
.today-link, .today-cta { box-sizing: border-box; overflow-wrap: anywhere; white-space: normal; }
.today-link { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; margin: 0; padding: 10px 8px; border: 0; background: transparent; color: var(--v2-brand); font-size: 14px; font-weight: 600; line-height: 1.5; }
.today-bar { position: sticky; z-index: 20; bottom: 0; flex: 0 0 auto; box-sizing: border-box; width: 100%; padding: 12px 24px calc(30px + env(safe-area-inset-bottom)); background: var(--v2-card); box-shadow: 0 -4px 16px color-mix(in srgb, var(--v2-ink) 8%, transparent); }
.today-cta {
  display: flex; align-items: center; justify-content: center; width: 100%; height: auto; margin: 0;
  min-height: 44px; min-height: max(44px, 3em); padding: 12px 20px; border: 0; border-radius: 14px;
  background:var(--ios-accent-fill); background-image: var(--v2-grad); color:var(--ios-on-accent);
  font-size: 16px; font-weight: 700; line-height: 1.5;
}
.today-link::after { border: 0; }
.today-cta::after { border: 0; }
.today-finished { width: 100%; margin-top: 20px; }
.today-link:focus-visible, .today-cta:focus-visible, .today-row:focus-visible { outline: none; box-shadow: var(--v2-focus); }
.today-facts { display: grid; gap: 8px; }
.empty { color: var(--v2-mut); font-size: 15px; line-height: 24px; overflow-wrap: anywhere; }
@media (max-width: 360px) {
  .today-pad { padding-right: 16px; padding-left: 16px; }
  .today-bar { padding-right: 16px; padding-left: 16px; }
}
@media (min-width: 768px) { .today-column { max-width: 720px; margin: 0 auto; } }
.today[data-motion='reduced'] .today-cta:active, .today[data-motion='off'] .today-cta:active { transform: none; }
:global(:root[data-theme='high-contrast'] .today .today-card), :global(:root[data-theme='high-contrast'] .today .today-note), :global(:root[data-theme='high-contrast'] .today .today-cta) { border: 2px solid var(--v2-ink); }
</style>
