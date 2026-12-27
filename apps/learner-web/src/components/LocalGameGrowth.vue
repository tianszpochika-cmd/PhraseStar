<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { localGameCopy, localGrowthCopy } from '@englishflow/i18n/local-game'
import { bindGrowth, initialGrowth, missionReversed } from '../../../../packages/domain/src/local-game/growth'
import type { LocalGameCode } from '../../../../packages/domain/src/local-game/session'
import AppIcon from './AppIcon.vue'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
import { useSessionStore } from '../stores/session'
import { bindCoursePoints,type CoursePoints } from '../../../../packages/domain/src/local-game/completion-score'

const session=useSessionStore()
const course=reactive<CoursePoints>({busy:false})
const points=bindCoursePoints(course,()=>session.principal?.subject,()=>apiClient.get('/gamification/me/summary'))
onMounted(points.refresh)
onBeforeUnmount(points.dispose)

const ui = useLearningUi()
const t = computed(() => localGrowthCopy(ui.locale.value))
const g = computed(() => localGameCopy(ui.locale.value))
const board = reactive(initialGrowth())
const profile = computed(() => board.current)
const props = defineProps<{ locked?:boolean }>()
const emit = defineEmits<{ play:[code:LocalGameCode] }>()
const missions = computed(() => profile.value?.missions)
const count = computed(() => missions.value?.daily.filter(task=>task.completed).length ?? 0)
function play(code:LocalGameCode) {
  const data=profile.value
  if (!data || props.locked || board.busy || board.error || missionReversed(data,code)
      || !data.missions?.daily.some(task=>task.gameCode===code && !task.completed)) return
  emit('play',code)
}
const growth = bindGrowth(board, (path, command, key) => command
  ? apiClient.post(path, command, { headers:{ 'Idempotency-Key': key! } }) : apiClient.get(path))
let dayCheck:number | undefined
function checkDay() { if (!document.hidden) void growth.checkDay() }
onMounted(() => {
  void growth.refresh()
  dayCheck=window.setInterval(checkDay,30000)
  document.addEventListener('visibilitychange',checkDay)
})
onBeforeUnmount(() => {
  if (dayCheck!==undefined) window.clearInterval(dayCheck)
  document.removeEventListener('visibilitychange',checkDay)
  growth.dispose()
})
</script>

<template>
  <section class="growth" data-local-growth :aria-busy="board.busy">
    <header class="row">
      <h2>{{ t.title }}</h2><button :disabled="board.busy" data-growth-refresh @click="growth.refresh">{{ g.read }}</button>
    </header>
    <div class="row" data-course-rewards>
      <strong>{{ t.coursePoints }}</strong>
      <span v-if="course.error" role="alert">{{ g.errors[course.error] }}</span>
      <span v-else-if="course.busy" role="status">{{ t.update }}</span>
      <span v-else-if="course.xp!==undefined" :data-course-score="course.xp">{{ course.xp }} · {{ t.courseStreak }} {{ t.days(course.streak ?? 0) }}</span>
      <button type="button" data-course-refresh :disabled="course.busy" @click="points.refresh()">{{ g.read }}</button>
      <small>{{ t.courseNote }}</small>
    </div>
    <p v-if="board.error" role="alert">{{ g.errors[board.error] }}</p>
    <p v-else-if="!profile" role="status">{{ t.update }}</p>
    <template v-else>
      <article class="summary" :data-outfit="profile.outfit" :data-room="profile.room">
        <svg viewBox="0 0 220 134" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
          <ellipse cx="110" cy="117" rx="90" ry="9" fill="currentColor" opacity=".15" stroke="none" />
          <g v-if="profile.room === 'GARDEN'"><path d="M41 109Q45 83 26 65Q54 66 50 86Q57 58 74 65Q54 87 56 110M173 105Q167 80 189 76Q186 100 173 105Z" fill="currentColor" fill-opacity=".28" /></g>
          <g v-else-if="profile.room === 'ORBIT'"><ellipse cx="112" cy="67" rx="101" ry="23" transform="rotate(-18 112 67)" /><circle cx="185" cy="28" r="9" fill="var(--v2-card)" /></g>
          <g v-else><path d="M23 93h52M28 110V93m41 17V93M45 89V64l12-12M46 54l14-9 13 12-20 7z" /><circle cx="65" cy="68" r="2" fill="currentColor" /></g>
          <path d="M78 111q-1-40 32-43t34 43z" fill="var(--v2-card)" />
          <rect x="72" y="30" width="77" height="59" rx="26" fill="var(--v2-card)" />
          <path d="M96 59v5m29-5v5m-20 7q6 5 12 0" />
          <path v-if="profile.outfit === 'RANGER'" d="M78 85q32 13 66 0l-2 11-9 2 26 12-6 7-33-17-38-4z" fill="currentColor" />
          <g v-if="profile.outfit === 'PILOT'">
            <path d="M71 47q35-53 80 0l-5 4-35-8-35 8z" fill="currentColor" />
            <path d="M105 30h11m-5-5v10" stroke="var(--v2-card)" />
            <path d="M93 95l17 11 17-11M161 48v12m-6-6h12" />
          </g>
          <path d="M51 17q2 9 10 10-8 1-10 10-1-9-10-10 9-1 10-10M176 47q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7" fill="currentColor" stroke="none" />
        </svg>
        <div class="column">
          <strong data-growth-xp>{{ t.level }} {{ profile.level }} · {{ profile.xp }} {{ t.xp }}</strong>
          <span>{{ t.streak }} {{ t.days(profile.streak) }} · {{ t.best }} {{ t.days(profile.best) }}</span>
          <template v-if="!missions">
            <span>{{ t.daily }} {{ profile.today.length }}/4 · {{ t.active }} {{ t.days(profile.activeDays) }} {{ profile.activeDays >= 3 ? t.complete : '' }}</span>
            <small>{{ t.goal }}</small>
            <span v-if="profile.badges.length">{{ t.achievements }} · {{ profile.badges.map(id => t.badges[id]).join(' · ') }}</span>
          </template>
        </div>
      </article>
      <section v-if="missions" class="options" :data-mission-day="missions.studyDay">
        <div class="column">
          <div class="row"><h3>{{ t.todayTasks }} · {{ count }}/{{ missions.daily.length }}</h3><small>{{ missions.studyDay }}</small></div>
          <div v-for="task in missions.daily" :key="task.gameCode" class="row line mission" :data-task-game="task.gameCode"
            :data-task-state="task.completed?'complete':missionReversed(profile,task.gameCode)?'reversed':'open'">
            <span>{{ g.modes[task.gameCode] }}</span>
            <span v-if="task.completed" class="done"><AppIcon name="check" />{{ t.reached }}</span>
            <small v-else-if="missionReversed(profile,task.gameCode)">{{ t.revokedToday }}</small>
            <button v-else type="button" :data-start-mission="task.gameCode" :disabled="locked || board.busy"
              :aria-label="t.startTask+' · '+g.modes[task.gameCode]" @click="play(task.gameCode)">{{ t.startTask }}<AppIcon name="chevron" /></button>
          </div>
          <small>{{ t.taskRule }}</small>
        </div>
        <div class="column">
          <div class="row" :data-week-start="profile.weekStart">
            <h3>{{ t.weeklyGoal }} · {{ t.days(missions.weeklyTarget) }}</h3>
            <span :data-week-progress="profile.activeDays">{{ t.active }} {{ t.days(profile.activeDays) }}</span>
          </div>
          <progress class="weekly" :value="Math.min(profile.activeDays,missions.weeklyTarget)" :max="missions.weeklyTarget" :aria-label="t.weeklyGoal" />
          <small>{{ profile.activeDays>=missions.weeklyTarget ? t.complete+' · ' : '' }}{{ t.rotates }}</small>
          <h3>{{ t.achievements }}</h3>
          <div v-for="item in missions.achievements" :key="item.code" class="row line" :data-achievement="item.code"
            :data-earned="String(item.earned)">
            <span>{{ t.badges[item.code] }} · <small>{{ t.badgeRules[item.code] }}</small></span>
            <span :class="{done:item.earned}"><AppIcon v-if="item.earned" name="star" />{{ item.progress }}/{{ item.target }} · {{ item.earned?t.earned:t.unearned }}</span>
          </div>
          <small>{{ t.progressNote }}</small>
        </div>
      </section>
      <section class="options">
        <div class="column">
          <h3>{{ t.outfit }}</h3>
          <button v-for="item in profile.outfits" :key="item.item" :data-equip="item.item"
            :aria-pressed="profile.outfit === item.item" :disabled="board.busy || profile.outfit === item.item || profile.xp < item.requiredXp"
            @click="growth.update({action:'EQUIP', item:item.item})">
            {{ t.outfits[item.item] }}<small>{{ profile.outfit === item.item ? t.selected : profile.xp >= item.requiredXp ? t.available : t.required + ' ' + item.requiredXp + ' ' + t.xp }}</small>
          </button>
        </div>
        <div class="column">
          <h3>{{ t.room }}</h3>
          <button v-for="item in profile.rooms" :key="item.item" :data-decorate="item.item"
            :aria-pressed="profile.room === item.item" :disabled="board.busy || profile.room === item.item || profile.xp < item.requiredXp"
            @click="growth.update({action:'DECORATE', item:item.item})">
            {{ t.rooms[item.item] }}<small>{{ profile.room === item.item ? t.selected : profile.xp >= item.requiredXp ? t.available : t.required + ' ' + item.requiredXp + ' ' + t.xp }}</small>
          </button>
        </div>
      </section>
      <section class="column">
        <div class="row">
          <h3>{{ t.board }} · {{ profile.thisWeek }} {{ t.xp }}</h3>
          <button :disabled="board.busy" :data-growth-board="profile.joined ? 'leave' : 'join'"
            @click="growth.update({action:profile.joined ? 'LEAVE' : 'JOIN'})">{{ profile.joined ? t.leave : t.join }}</button>
        </div>
        <small>{{ t.privacy }}</small>
        <div v-for="(entry,i) in profile.ranking" :key="entry.alias" class="row line" data-growth-rank>
          <span>{{ i + 1 }} · {{ entry.alias }} {{ entry.self ? t.self : '' }}</span><span>{{ entry.xp }} {{ t.xp }}</span>
        </div>
      </section>
      <section class="column">
        <h3>{{ t.ledger }}</h3>
        <small>{{ profile.awards.length ? t.reverseRule : t.empty }}</small>
        <div v-for="award in profile.awards" :key="award.awardId" class="row line">
          <span>{{ award.day }} · {{ g.modes[award.gameCode] }} · {{ award.xp }} {{ t.xp }}</span>
          <small v-if="award.revoked" :data-reversed="award.gameCode">{{ t.reversed }}</small>
          <button v-else :disabled="board.busy" :data-reverse="award.gameCode"
            @click="growth.update({action:'REVOKE',awardId:award.awardId})">{{ t.undo }}</button>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.growth,.column,.options { display:grid; gap:var(--v2-space-3); min-width:0; align-content:start }
.growth { background:var(--v2-card); padding:var(--v2-space-5); border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); gap:var(--v2-space-5) }
.row,.growth button { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:var(--v2-space-2) }
.growth button { font:inherit; color:var(--v2-ink); background:var(--v2-card); border:1px solid var(--v2-line); border-radius:var(--v2-radius-md); padding:var(--v2-space-2) var(--v2-space-3); cursor:pointer }
.growth button:disabled { cursor:default; color:var(--v2-mut); opacity:1 }
.growth button[aria-pressed=true] { color:var(--v2-brand); background:var(--v2-soft); border-color:currentColor }
.growth small { font-size:var(--v2-text-sm); color:var(--v2-mut) }
.growth :is(h2,h3) { margin:0; font-size:var(--v2-text-lg) }
.growth h3 { font-size:var(--v2-text-md) }
.options { grid-template-columns:repeat(2,minmax(0,1fr)); gap:var(--v2-space-5) }
.summary { display:flex; flex-wrap:wrap; align-items:center; gap:var(--v2-space-4); padding:var(--v2-space-4); background:var(--v2-soft); border-radius:var(--v2-radius-md) }
.summary svg { width:min(13rem,100%); color:var(--v2-brand) }
.summary[data-room=GARDEN] { background:var(--v2-ok-soft) }
.summary[data-room=GARDEN] svg { color:var(--v2-ok) }
.summary[data-room=ORBIT] { background:var(--v2-grad-soft) }
.line { padding-top:var(--v2-space-2); border-top:1px solid var(--v2-line) }
.mission { min-height:var(--v2-space-12); overflow-wrap:anywhere }
.mission button { min-height:var(--v2-space-12); color:var(--v2-brand) }
.weekly { width:100%; accent-color:var(--v2-brand) }
.done { display:inline-flex; align-items:center; gap:var(--v2-space-1); color:var(--v2-ok); font-weight:600 }
@media (max-width:38rem) { .options { grid-template-columns:minmax(0,1fr) } }
</style>
