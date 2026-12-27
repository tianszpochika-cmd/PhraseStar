<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
// H5 preserves workspace symlinks. Keep live copy updates on the source path, outside Vite's node_modules cache.
import { localGameCopy, localGrowthCopy } from '../../../../packages/i18n/src/local-game'
import { bindGrowth, initialGrowth, missionReversed } from '../../../../packages/domain/src/local-game/growth'
import type { LocalGameCode } from '../../../../packages/domain/src/local-game/session'
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
import AppIcon from './AppIcon.vue'
import { useSessionStore } from '../stores/session'
import { bindCoursePoints,type CoursePoints } from '../../../../packages/domain/src/local-game/completion-score'

const session=useSessionStore()
const course=reactive<CoursePoints>({busy:false})
const points=bindCoursePoints(course,()=>session.verifiedSubject,()=>mobileApiClient.request('/gamification/me/summary'))
onMounted(points.refresh)
onBeforeUnmount(points.dispose)

const t = computed(() => localGrowthCopy(b10UiLocale.value))
const g = computed(() => localGameCopy(b10UiLocale.value))
const state = reactive(initialGrowth())
const profile = computed(() => state.current)
const props = defineProps<{locked?:boolean}>()
const emit = defineEmits<{play:[code:LocalGameCode]}>()
const missions = computed(() => profile.value?.missions)
const count = computed(() => missions.value?.daily.filter(task=>task.completed).length ?? 0)
function play(code:LocalGameCode) {
  const data=profile.value
  if (!data || props.locked || state.busy || state.error || missionReversed(data,code)
      || !data.missions?.daily.some(task=>task.gameCode===code && !task.completed)) return
  emit('play',code)
}
const actions = bindGrowth(state, (path, command, key) => mobileApiClient.request(path, command
  ? { method:'POST', data: command, header:{ 'Idempotency-Key':key! } } : {}))
let dayCheck:number | undefined
function checkDay() { if (!document.hidden) void actions.checkDay() }
onMounted(() => {
  void actions.refresh()
  dayCheck=window.setInterval(checkDay,30000)
  document.addEventListener('visibilitychange',checkDay)
})
onBeforeUnmount(() => {
  if (dayCheck!==undefined) window.clearInterval(dayCheck)
  document.removeEventListener('visibilitychange',checkDay)
  actions.dispose()
})
</script>

<template>
  <view class="growth" data-local-growth="mobile" :aria-busy="state.busy">
    <view class="row">
      <text class="heading" role="heading">{{ t.title }}</text>
      <button :disabled="state.busy" data-growth-refresh="1" :aria-label="g.read" @click="actions.refresh"><AppIcon name="refresh" /></button>
    </view>
    <text v-if="state.error" role="alert">{{ g.errors[state.error] }}</text>
    <text v-else-if="!profile" role="status">{{ t.update }}</text>
    <view class="card" data-course-rewards>
      <view class="row">
        <text class="heading">{{ t.coursePoints }}</text>
        <button :disabled="course.busy" data-course-refresh :aria-label="g.read" @click="points.refresh()"><AppIcon name="refresh" /></button>
      </view>
      <text v-if="course.error" role="alert">{{ g.errors[course.error] }}</text>
      <text v-else-if="course.busy" role="status">{{ t.update }}</text>
      <text v-else-if="course.xp!==undefined" :data-course-score="course.xp">{{ course.xp }} · {{ t.courseStreak }} {{ t.days(course.streak ?? 0) }}</text>
      <text>{{ t.courseNote }}</text>
    </view>
    <template v-if="profile && !state.error">
      <view class="card">
        <view class="scene" :class="profile.room" :data-room="profile.room" :data-outfit="profile.outfit">
          <view class="character" aria-hidden="true">
            <view class="mask"><view v-if="profile.outfit === 'PILOT'" class="helmet"><AppIcon name="star" :size="16" /></view></view>
            <view class="body" :class="{ scarf: profile.outfit === 'RANGER' }" />
            <view v-if="profile.room === 'ORBIT'" class="orbit" />
            <view v-if="profile.room === 'GARDEN'" class="leaves" />
          </view>
          <view class="lines">
            <text class="heading" data-growth-xp="1">{{ t.level }} {{ profile.level }} · {{ profile.xp }} {{ t.xp }}</text>
            <text>{{ t.streak }} {{ t.days(profile.streak) }}</text>
            <text>{{ t.best }} {{ t.days(profile.best) }}</text>
          </view>
        </view>
        <view v-if="missions" class="mission-list" :data-mission-day="missions.studyDay">
          <view class="row"><text class="heading">{{ t.todayTasks }} · {{ count }}/{{ missions.daily.length }}</text><text class="hint">{{ missions.studyDay }}</text></view>
          <view v-for="task in missions.daily" :key="task.gameCode" class="row challenge" :data-task-game="task.gameCode"
            :data-task-state="task.completed?'complete':missionReversed(profile,task.gameCode)?'reversed':'open'">
            <text>{{ g.modes[task.gameCode] }}</text>
            <view v-if="task.completed" class="done"><AppIcon name="check" :size="16" /><text>{{ t.reached }}</text></view>
            <text v-else-if="missionReversed(profile,task.gameCode)" class="hint">{{ t.revokedToday }}</text>
            <button v-else :data-start-mission="task.gameCode" :disabled="locked || state.busy"
              :aria-label="t.startTask+' · '+g.modes[task.gameCode]" @click="play(task.gameCode)">
              {{ t.startTask }}<AppIcon name="chev" :size="16" />
            </button>
          </view>
          <text class="hint">{{ t.taskRule }}</text>
          <view class="row" :data-week-start="profile.weekStart">
            <text class="heading">{{ t.weeklyGoal }} · {{ t.days(missions.weeklyTarget) }}</text>
            <text :data-week-progress="profile.activeDays">{{ t.active }} {{ t.days(profile.activeDays) }}</text>
          </view>
          <view class="week-track" role="progressbar" :aria-label="t.weeklyGoal" :aria-valuemax="missions.weeklyTarget"
            :aria-valuenow="Math.min(profile.activeDays,missions.weeklyTarget)">
            <view :style="{width:Math.min(100,100*profile.activeDays/missions.weeklyTarget)+'%'}" />
          </view>
          <text class="hint">{{ profile.activeDays>=missions.weeklyTarget ? t.complete+' · ' : '' }}{{ t.rotates }}</text>
          <text class="heading">{{ t.achievements }}</text>
          <view v-for="item in missions.achievements" :key="item.code" class="row" :data-achievement="item.code" :data-earned="String(item.earned)">
            <view class="lines"><text>{{ t.badges[item.code] }}</text><text class="hint">{{ t.badgeRules[item.code] }}</text></view>
            <view :class="{done:item.earned}"><AppIcon v-if="item.earned" name="star" :size="16" />
              <text>{{ item.progress }}/{{ item.target }} · {{ item.earned?t.earned:t.unearned }}</text>
            </view>
          </view>
          <text class="hint">{{ t.progressNote }}</text>
        </view>
        <template v-else>
          <view class="row">
            <text>{{ t.daily }} {{ profile.today.length }}/4</text><text>{{ t.active }} {{ t.days(profile.activeDays) }}</text>
          </view>
          <text class="hint">{{ t.goal }}</text>
          <view v-if="profile.badges.length" class="achievements">
            <view v-for="badge in profile.badges" :key="badge"><AppIcon name="star" :size="16" /><text>{{ t.badges[badge] }}</text></view>
          </view>
        </template>
        <text class="heading">{{ t.outfit }}</text>
        <view class="choices">
          <button v-for="entry in profile.outfits" :key="entry.item" :data-equip="entry.item"
            :aria-pressed="profile.outfit === entry.item" :class="{ active: profile.outfit === entry.item }"
            :disabled="state.busy || entry.item === profile.outfit || profile.xp < entry.requiredXp"
            @click="actions.update({action:'EQUIP',item:entry.item})">
            <text>{{ t.outfits[entry.item] }}</text>
            <text>{{ profile.outfit === entry.item ? t.selected : profile.xp >= entry.requiredXp ? t.available : entry.requiredXp + ' ' + t.xp }}</text>
          </button>
        </view>
        <text class="heading">{{ t.room }}</text>
        <view class="choices">
          <button v-for="entry in profile.rooms" :key="entry.item" :data-decorate="entry.item"
            :aria-pressed="profile.room === entry.item" :class="{ active: profile.room === entry.item }"
            :disabled="state.busy || entry.item === profile.room || profile.xp < entry.requiredXp"
            @click="actions.update({action:'DECORATE',item:entry.item})">
            <text>{{ t.rooms[entry.item] }}</text>
            <text>{{ profile.room === entry.item ? t.selected : profile.xp >= entry.requiredXp ? t.available : entry.requiredXp + ' ' + t.xp }}</text>
          </button>
        </view>
      </view>
      <view class="card">
        <view class="row">
          <text class="heading">{{ t.board }} · {{ profile.thisWeek }} {{ t.xp }}</text>
          <button :disabled="state.busy" :data-growth-board="profile.joined ? 'leave' : 'join'"
            @click="actions.update({ action:profile.joined ? 'LEAVE' : 'JOIN' })">{{ profile.joined ? t.leave : t.join }}</button>
        </view>
        <text class="hint">{{ t.privacy }}</text>
        <view v-for="(entry,i) in profile.ranking" :key="entry.alias" data-growth-rank="1" class="row">
          <text>{{ i + 1 }} · {{ entry.alias }} {{ entry.self ? t.self : '' }}</text>
          <text>{{ entry.xp }} {{ t.xp }}</text>
        </view>
      </view>
      <view class="card">
        <text class="heading">{{ t.ledger }}</text>
        <text class="hint">{{ profile.awards.length ? t.reverseRule : t.empty }}</text>
        <view v-for="entry in profile.awards" :key="entry.awardId" class="row ledger">
          <view class="lines"><text>{{ g.modes[entry.gameCode] }} · {{ entry.xp }} {{ t.xp }}</text><text class="hint">{{ entry.day }}</text></view>
          <text v-if="entry.revoked" :data-reversed="entry.gameCode">{{ t.reversed }}</text>
          <button v-else :disabled="state.busy" :data-reverse="entry.gameCode" @click="actions.update({action:'REVOKE',awardId:entry.awardId})">
            {{ t.undo }}
          </button>
        </view>
      </view>
    </template>
  </view>
</template>

<style scoped lang="scss">
.mission-list { display:grid; grid-template-columns:minmax(0,1fr); gap:var(--v2-space-3); padding-block:var(--v2-space-2) }
.mission-list .challenge { min-height:var(--v2-space-12); border-top:1px solid var(--v2-line); padding-top:var(--v2-space-2) }
.mission-list .challenge button { color:var(--v2-brand); padding-inline:var(--v2-space-3) }
.week-track,.week-track view { height:var(--v2-space-2); border-radius:var(--v2-radius-pill); background:var(--v2-soft) }
.week-track view { background:var(--v2-brand) }
.done { display:flex; align-items:center; gap:var(--v2-space-1); color:var(--v2-ok); font-weight:600 }
.growth,.card,.lines { display:flex; flex-direction:column; gap:var(--v2-space-3); min-width:0; color:var(--v2-ink); font-size:var(--v2-text-sm); overflow-wrap:anywhere }
.lines { gap:var(--v2-space-1) }
.card { padding:var(--v2-space-4); border-radius:var(--v2-radius-lg); background:var(--v2-card); border:1px solid var(--v2-line); box-shadow:var(--v2-shadow) }
.row,.achievements,.scene,.achievements > view { display:flex; align-items:center; gap:var(--v2-space-2); flex-wrap:wrap; justify-content:space-between }
.heading { font-size:var(--v2-text-md); font-weight:700 }
.hint { color:var(--v2-mut) }
.growth button { font:inherit; color:var(--v2-ink); margin:0; padding:var(--v2-space-2); min-height:var(--v2-space-12); border:1px solid var(--v2-line); border-radius:var(--v2-radius-md); line-height:1.4; background:var(--v2-card); display:flex; justify-content:center; align-items:center }
.growth button::after { border:none }
.choices { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:var(--v2-space-2) }
.choices button { min-width:0; flex-direction:column; gap:var(--v2-space-1); padding-inline:var(--v2-space-1) }
.choices button[disabled] { color:var(--v2-mut); opacity:1 }
.choices button.active { color:var(--v2-brand); background:var(--v2-soft); border-color:currentColor; font-weight:650 }
.scene { justify-content:space-evenly; padding:var(--v2-space-3); border-radius:var(--v2-radius-md); background:var(--v2-soft); color:var(--v2-brand) }
.scene.GARDEN { color:var(--v2-ok); background:var(--v2-ok-soft) }
.scene.ORBIT { background:var(--v2-grad-soft) }
.character { width:6rem; height:5rem; position:relative }
.mask,.body,.helmet,.orbit,.leaves { position:absolute; border:2px solid currentColor; background:var(--v2-card) }
.mask { width:58%; height:49%; top:15%; left:20%; border-radius:45%; z-index:1 }
.mask::after,.mask::before { content:''; position:absolute; top:45%; width:7%; height:18%; background:currentColor; border-radius:50% }
.mask::after { left:32% }
.mask::before { right:32% }
.helmet { width:100%; height:52%; top:-26%; left:-4%; border-radius:50% 50% 18% 18%; display:grid; place-items:center; background:var(--v2-brand); color:var(--v2-inverse) }
.body { bottom:9%; left:24%; height:42%; width:50%; border-radius:48% 48% 22% 22% }
.body.scarf::after { content:''; position:absolute; left:-5%; top:40%; width:116%; height:24%; background:currentColor; transform:rotate(-4deg); border-radius:var(--v2-radius-pill) }
.orbit { inset:36% 0 27%; background:transparent; border-radius:50%; transform:rotate(-18deg); border-top-color:transparent; z-index:2 }
.leaves { width:20%; height:24%; left:4%; bottom:8%; border-radius:0 80% 0 80%; background:currentColor }
.ledger { border-top:1px solid var(--v2-line); padding-top:var(--v2-space-3) }
</style>
