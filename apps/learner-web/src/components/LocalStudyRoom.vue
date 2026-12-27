<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { localGameCopy, localRoomCopy } from '@englishflow/i18n/local-game'
import { bindStudio, countdown, initialStudio, presets, staleTarget } from '../../../../packages/domain/src/local-game/room'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
import AppIcon from './AppIcon.vue'

const ui = useLearningUi()
const t = computed(() => localRoomCopy(ui.locale.value))
const common = computed(() => localGameCopy(ui.locale.value))
const model = reactive(initialStudio())
const room = computed(() => model.view)
const focus = computed(() => room.value?.focus)
const studio = bindStudio(model, (path, body, key) => body
  ? apiClient.post(path,body,{headers:{'Idempotency-Key':key!}}) : apiClient.get(path))
function shown() { if (!document.hidden) void studio.sync() }
const ticker = window.setInterval(() => { if (!document.hidden) void studio.tick() },500)
onMounted(() => { document.addEventListener('visibilitychange',shown); void studio.sync() })
onBeforeUnmount(() => { document.removeEventListener('visibilitychange',shown); window.clearInterval(ticker); studio.dispose() })
</script>

<template>
  <section class="v2-page study-room" data-study-room="web" :aria-busy="model.pending">
    <header class="row">
      <div><h1>{{ t.title }}</h1><p>{{ t.privacy }}</p></div>
      <RouterLink :to="{ name:'home' }">{{ common.back }}</RouterLink>
    </header>
    <section v-if="model.error" class="panel" role="alert">
      <p>{{ common.errors[model.error] }}</p>
      <button data-room-retry @click="studio.sync">{{ common.retry }}</button>
    </section>
    <p v-else-if="!room" role="status">{{ t.syncing }}</p>
    <div v-else-if="!room.open" class="panel">
      <button class="primary" :disabled="model.pending" data-room-init @click="studio.send('INIT')">{{ t.open }}</button>
    </div>
    <div v-else class="layout">
      <section class="panel">
        <div class="row"><h2>{{ room.visit ? room.visit.seatIndex + ' ' + t.seat : t.prompt }}</h2>
          <button :disabled="model.pending" data-room-refresh @click="studio.sync">{{ t.refresh }}</button>
        </div>
        <div class="seats">
          <button v-for="seat in room.seats" :key="seat.seatIndex" :data-room-seat="seat.seatIndex" :data-seat="seat.status"
            :aria-pressed="seat.status === 'SELF' || model.target?.seatIndex === seat.seatIndex && !staleTarget(model)"
            :disabled="model.pending || (room.visit ? seat.status !== 'OCCUPIED' : seat.status !== 'FREE')" @click="studio.seat(seat)">
            <span><AppIcon :name="seat.status === 'FREE' ? 'book' : 'user'" :size="16" />{{ seat.seatIndex }}</span>
            <small>{{ seat.status === 'SELF' ? t.own : seat.status === 'FREE' ? t.free : t.occupied }}</small>
          </button>
        </div>
        <button v-if="room.visit" :disabled="model.pending" data-room-leave @click="studio.send('LEAVE')">{{ t.leave }}</button>
      </section>
      <aside v-if="room.visit" class="column">
        <section class="panel focus" :data-focus="focus?.state ?? 'IDLE'">
          <template v-if="focus && focus.state !== 'COMPLETED'">
            <h2>{{ focus.state === 'RUNNING' ? t.running : t.paused }}</h2>
            <strong role="timer">{{ countdown(model.seconds) }}</strong>
            <div class="row">
              <button v-if="focus.state === 'RUNNING'" :disabled="model.pending" data-room-pause @click="studio.send('PAUSE')">{{ t.pause }}</button>
              <button v-else :disabled="model.pending" data-room-resume @click="studio.send('RESUME')">{{ t.resume }}</button>
              <button class="primary" :disabled="model.pending" data-room-finish @click="studio.send('FINISH')">{{ t.finish }}</button>
            </div>
          </template>
          <template v-else>
            <h2 v-if="focus">{{ t.finished }}</h2>
            <strong v-if="focus" role="timer">{{ countdown(focus.qualifiedSeconds) }}</strong>
            <button v-for="minutes in [25,45]" :key="minutes" :data-room-start="minutes"
              :disabled="model.pending" @click="studio.send('START',minutes)">{{ t.start }} {{ minutes }} {{ t.minutes }}</button>
          </template>
          <p>{{ t.focusNote }}</p>
        </section>
        <section class="panel">
          <div class="row"><h2>{{ t.signal }}</h2><button :disabled="model.pending" data-room-all @click="model.target = undefined">{{ t.all }}</button></div>
          <p v-if="staleTarget(model)" role="alert">{{ t.expired }}</p>
          <p v-else>{{ t.target }} · {{ model.target ? model.target.seatIndex + ' ' + t.seat : t.all }} · {{ t.hint }}</p>
          <div class="messages">
            <button v-for="preset in presets" :key="preset" :data-room-preset="preset" :disabled="model.pending || staleTarget(model)"
              @click="studio.send('PRESET',preset)">{{ t.actions[preset] }}</button>
          </div>
          <div aria-live="polite">
            <p v-if="!room.signals.length">{{ t.quiet }}</p>
            <p v-for="(signal,i) in room.signals" :key="i" :data-room-signal="signal.presetCode" :data-own="signal.self">
              {{ signal.self ? t.self : t.peer }} · {{ signal.directed ? t.directed : t.all }} · {{ t.actions[signal.presetCode] }}
            </p>
          </div>
        </section>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.study-room,.panel,.column,.layout { display:grid; align-content:start; gap:var(--v2-space-4); min-width:0; color:var(--v2-ink); line-height:1.6; overflow-wrap:anywhere }
.study-room { max-width:68rem; margin-inline:auto }
.study-room :is(h1,h2,p) { margin:0 }
.study-room a { color:var(--v2-brand) }
.study-room h1 { font-size:var(--v2-text-xl) }
.study-room h2 { font-size:var(--v2-text-lg) }
.study-room :is(p,small) { color:var(--v2-mut); font-size:var(--v2-text-sm) }
.layout:has(aside) { grid-template-columns:minmax(0,1.5fr) minmax(0,1fr); align-items:start }
.panel { border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); background:var(--v2-card); padding:var(--v2-space-5); box-shadow:var(--v2-shadow) }
.messages,.row,.seats span { display:flex; align-items:center; flex-wrap:wrap; gap:var(--v2-space-2) }
.row { justify-content:space-between }
.seats { display:grid; gap:var(--v2-space-3); grid-template-columns:repeat(5,minmax(0,1fr)) }
.study-room button { cursor:pointer; font:inherit; color:var(--v2-ink); background:var(--v2-card); border:1px solid var(--v2-line); border-radius:var(--v2-radius-md); padding:var(--v2-space-2) var(--v2-space-3); min-width:0 }
.seats button { display:grid; place-items:center; padding-inline:0; gap:var(--v2-space-1); border-bottom-width:var(--v2-space-1) }
.study-room button:disabled { cursor:default; color:var(--v2-mut); opacity:1 }
.study-room button:hover:not(:disabled),.seats button[aria-pressed=true] { color:var(--v2-brand); border-color:currentColor; background:var(--v2-soft) }
.study-room .primary { background:var(--v2-brand); color:var(--v2-inverse) }
.focus { background:var(--v2-grad-soft) }
.focus strong { font-variant-numeric:tabular-nums; font-size:var(--v2-text-2xl); color:var(--v2-brand) }
@media (max-width:54rem) { .layout:has(aside) { grid-template-columns:minmax(0,1fr) } .seats { grid-template-columns:repeat(4,minmax(0,1fr)) } }
</style>
