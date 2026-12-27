<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { localGameCopy, localRoomCopy } from '@englishflow/i18n/local-game'
import { bindStudio, countdown, initialStudio, presets, staleTarget } from '../../../../packages/domain/src/local-game/room'
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
import { openUniPage } from '../platform/uni-runtime'
import MobilePageHeader from './MobilePageHeader.vue'
import AppIcon from './AppIcon.vue'

const t = computed(() => localRoomCopy(b10UiLocale.value))
const g = computed(() => localGameCopy(b10UiLocale.value))
const model = reactive(initialStudio())
const room = computed(() => model.view)
const focus = computed(() => room.value?.focus)
const studio = bindStudio(model, (path,body,key) => mobileApiClient.request(path,body
  ? { method:'POST',data:body,header:{'Idempotency-Key':key!} } : {}))
function visible() { if (!document.hidden) void studio.sync() }
const ticker = window.setInterval(() => { if (!document.hidden) void studio.tick() },500)
onMounted(() => { document.addEventListener('visibilitychange',visible); void studio.sync() })
onBeforeUnmount(() => { document.removeEventListener('visibilitychange',visible); window.clearInterval(ticker); studio.dispose() })
</script>

<template>
  <MobilePageHeader :title="t.title" tone="blue" page="not-open" :show-settings="false" />
  <view class="study-room" data-study-room="mobile" :aria-busy="model.pending">
    <text class="muted">{{ t.privacy }}</text>
    <view v-if="model.error" class="card" role="alert">
      <text>{{ g.errors[model.error] }}</text>
      <button data-room-retry="1" @click="studio.sync"><AppIcon name="refresh" />{{ g.retry }}</button>
    </view>
    <text v-else-if="!room" role="status">{{ t.syncing }}</text>
    <button v-else-if="!room.open" class="primary" :disabled="model.pending" data-room-init="1" @click="studio.send('INIT')">
      <AppIcon name="book" />{{ t.open }}
    </button>
    <template v-else>
      <view v-if="room.visit" class="card focus" :data-focus="focus?.state ?? 'IDLE'">
        <view class="row spread">
          <text class="heading">{{ room.visit.seatIndex }} {{ t.seat }}</text>
          <text v-if="focus">{{ focus.state === 'COMPLETED' ? t.finished : focus.state === 'RUNNING' ? t.running : t.paused }}</text>
        </view>
        <text v-if="focus" class="timer" role="timer">{{ countdown(focus.state === 'COMPLETED' ? focus.qualifiedSeconds : model.seconds) }}</text>
        <view v-if="focus && focus.state !== 'COMPLETED'" class="row">
          <button v-if="focus.state === 'RUNNING'" :disabled="model.pending" data-room-pause="1" @click="studio.send('PAUSE')">{{ t.pause }}</button>
          <button v-else :disabled="model.pending" data-room-resume="1" @click="studio.send('RESUME')">{{ t.resume }}</button>
          <button class="primary" :disabled="model.pending" data-room-finish="1" @click="studio.send('FINISH')"><AppIcon name="check" />{{ t.finish }}</button>
        </view>
        <view v-else class="row">
          <button v-for="minutes in [25,45]" :key="minutes" :data-room-start="minutes" :disabled="model.pending"
            @click="studio.send('START',minutes)"><AppIcon name="clock" :size="16" />{{ t.start }} {{ minutes }} {{ t.minutes }}</button>
        </view>
        <text class="muted">{{ t.focusNote }}</text>
      </view>
      <view class="card">
        <view class="row spread">
          <text>{{ room.visit ? t.hint : t.prompt }}</text>
          <button :disabled="model.pending" data-room-refresh="1" :aria-label="t.refresh" @click="studio.sync"><AppIcon name="refresh" /></button>
        </view>
        <view class="seats">
          <button v-for="seat in room.seats" :key="seat.seatIndex" :data-room-seat="seat.seatIndex" :data-seat="seat.status"
            :class="{ active: seat.status === 'SELF' || model.target?.seatIndex === seat.seatIndex && !staleTarget(model) }"
            :disabled="model.pending || (room.visit ? seat.status !== 'OCCUPIED' : seat.status !== 'FREE')" @click="studio.seat(seat)">
            <text class="heading">{{ seat.seatIndex }}</text><text>{{ seat.status === 'SELF' ? t.own : seat.status === 'FREE' ? t.free : t.occupied }}</text>
          </button>
        </view>
      </view>
      <template v-if="room.visit">
        <view class="card">
          <view class="row spread">
            <text class="heading">{{ t.signal }}</text>
            <button :disabled="model.pending" data-room-all="1" @click="model.target = undefined">{{ t.all }}</button>
          </view>
          <text v-if="staleTarget(model)" role="alert">{{ t.expired }}</text>
          <text v-else class="muted">{{ t.target }} · {{ model.target ? model.target.seatIndex + ' ' + t.seat : t.all }}</text>
          <view class="row">
            <button v-for="preset in presets" :key="preset" :data-room-preset="preset" :disabled="model.pending || staleTarget(model)"
              @click="studio.send('PRESET',preset)">{{ t.actions[preset] }}</button>
          </view>
          <text v-if="!room.signals.length" class="muted">{{ t.quiet }}</text>
          <text v-for="(signal,i) in room.signals" :key="i" :data-room-signal="signal.presetCode" :data-own="signal.self">
            {{ signal.self ? t.self : t.peer }} · {{ signal.directed ? t.directed : t.all }} · {{ t.actions[signal.presetCode] }}
          </text>
        </view>
        <button :disabled="model.pending" data-room-leave="1" @click="studio.send('LEAVE')">{{ t.leave }}</button>
      </template>
    </template>
    <button class="quiet" @click="openUniPage('/pages/home/home')"><AppIcon name="home" />{{ g.back }}</button>
  </view>
</template>

<style scoped lang="scss">
.study-room,.card { display:flex; flex-direction:column; min-width:0; gap:var(--v2-space-3); line-height:1.55; color:var(--v2-ink); font-size:var(--v2-text-sm); overflow-wrap:anywhere }
.study-room { max-width:36rem; margin-inline:auto; padding-bottom:var(--v2-space-12) }
.heading { font-size:var(--v2-text-md); font-weight:700 }
.muted { color:var(--v2-mut) }
.card { background:var(--v2-card); border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); padding:var(--v2-space-4); box-shadow:var(--v2-shadow) }
.row,.study-room button { display:flex; align-items:center; gap:var(--v2-space-2); flex-wrap:wrap }
.spread { justify-content:space-between }
.spread > text { flex:1; min-width:0 }
.study-room button { background:var(--v2-card); color:inherit; border:1px solid var(--v2-line); padding:var(--v2-space-2) var(--v2-space-3); border-radius:var(--v2-radius-md); margin:0; font:inherit; min-height:var(--v2-space-12); justify-content:center; min-width:0 }
.study-room button::after { border:0 }
.seats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:var(--v2-space-2) }
.seats button { flex-direction:column; gap:0; padding-inline:0; border-bottom-width:var(--v2-space-1) }
.seats button[disabled] { opacity:1; color:var(--v2-mut) }
.seats .active { border-color:currentColor; background:var(--v2-soft); color:var(--v2-brand) }
.study-room .quiet { background:transparent; color:var(--v2-brand); border:0 }
.focus { background:var(--v2-grad-soft) }
.timer { text-align:center; font-size:var(--v2-text-2xl); font-weight:700; color:var(--v2-brand); font-variant-numeric:tabular-nums }
.focus .row:not(.spread) button { flex:1; padding-inline:var(--v2-space-1) }
.focus .row .primary,.study-room > .primary { background:var(--v2-brand); color:var(--v2-inverse) }
</style>
