<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { localGameCopy } from '@englishflow/i18n/local-game'
import { answerOf, bindGame, gameCodes, initialGame } from '../../../../packages/domain/src/local-game/session'
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
import { openUniPage } from '../platform/uni-runtime'
import MobilePageHeader from './MobilePageHeader.vue'
import AppIcon from './AppIcon.vue'
import LocalGameGrowth from './LocalGameGrowth.vue'

const symbols = { SENTENCE_TRAIN: 'ticket', WORD_MATCH: 'swap', WORD_DEFENSE: 'shield', WORD_PUZZLE: 'grid' } as const
const t = computed(() => localGameCopy(b10UiLocale.value))
const board = reactive(initialGame())
const game = bindGame(board, (path, command, key) => mobileApiClient.request(path, command
  ? { method: 'POST', data: command, header: { 'Idempotency-Key': key! } } : {}))
const round = computed(() => board.current)
const mode = computed(() => round.value?.gameCode)
const question = computed(() => round.value?.challenge)
const canAnswer = computed(() => answerOf(board) !== undefined && !board.busy)
const lobby = computed(() => ['EMPTY', 'FINISHED', 'ABANDONED'].includes(round.value?.state ?? ''))
const ticker = window.setInterval(game.tick, 250)
onMounted(game.refresh)
onBeforeUnmount(() => { window.clearInterval(ticker); game.dispose() })
</script>

<template>
  <MobilePageHeader :title="lobby || !mode ? t.heading : t.modes[mode]" tone="gold" page="not-open" :show-settings="false" />
  <view class="games" data-local-games="mobile" :data-round-state="round?.state" :aria-busy="board.busy">
    <view v-if="board.error" class="sheet" role="alert">
      <text>{{ t.errors[board.error] }}</text>
      <button data-game-retry="1" @click="game.refresh"><AppIcon name="refresh" /> {{ board.error === 'stale' ? t.read : t.retry }}</button>
    </view>
    <text v-else-if="!round" role="status">{{ t.loading }}</text>
    <template v-else-if="lobby">
      <view v-if="round.state === 'FINISHED' && mode" class="sheet hero" data-game-result="1">
        <view class="row">
          <view class="planet"><AppIcon :name="symbols[mode]" :size="24" /></view>
          <view class="stack">
            <text class="title">{{ t.modes[mode] }} · {{ round.passed ? t.passed : t.tryAgain }}</text>
            <text class="muted">{{ t.accuracy }} {{ round.correct }} / {{ round.total }}<text v-if="round.xp != null"> · {{ t.xp }} +{{ round.xp }}</text></text>
          </view>
        </view>
        <button class="primary" :disabled="board.busy" data-game-replay="1" @click="game.send('START', mode)">
          <AppIcon name="refresh" />{{ t.replay }}
        </button>
      </view>
      <text class="muted">{{ t.intro }}</text>
      <view class="sheet menu" :aria-label="t.menu">
        <button v-for="code in gameCodes" :key="code" :data-game-start="code" :disabled="board.busy" @click="game.send('START', code)">
          <view class="planet"><AppIcon :name="symbols[code]" :size="24" /></view>
          <view class="stack">
            <text class="title">{{ t.modes[code] }}</text><text class="muted">{{ t.rules[code] }}</text>
          </view>
          <AppIcon name="chev" />
        </button>
      </view>
      <LocalGameGrowth :locked="board.busy || !!board.error" @play="game.send('START', $event)" />
    </template>
    <template v-else-if="mode">
      <view class="sheet">
        <view class="row spread">
          <text class="muted">{{ t.question }} {{ round.position }} / {{ round.total }} · {{ t.accuracy }} {{ round.correct }}</text>
          <button v-if="round.state === 'RUNNING'" class="quiet" :disabled="board.busy" data-game-pause="1" @click="game.send('PAUSE')">
            <AppIcon name="clock" />{{ t.pause }}
          </button>
        </view>
        <view v-if="round.state === 'PAUSED'" class="panel">
          <text class="title">{{ t.paused }}</text><text class="muted">{{ t.pauseNote }}</text>
          <button class="primary" data-game-resume="1" :disabled="board.busy" @click="game.send('RESUME')">
            <AppIcon name="arrow" />{{ t.resume }}
          </button>
        </view>
        <view v-else-if="round.state === 'FEEDBACK' && round.feedback" class="panel" role="status" data-game-feedback="1">
          <view class="row">
            <AppIcon :name="round.feedback.correct ? 'check' : 'alert'" />
            <text class="title">{{ round.feedback.late ? t.late : round.feedback.correct ? t.correct : t.missed }}</text>
          </view>
          <text class="muted">{{ t.reference }}</text>
          <text class="answer">{{ round.feedback.correction }}</text>
          <button class="primary" data-game-next="1" :disabled="board.busy" @click="game.send('NEXT')">
            {{ round.position === round.total ? t.finish : t.next }}<AppIcon name="arrow" />
          </button>
        </view>
        <template v-else-if="round.state === 'RUNNING' && question">
          <text class="muted">{{ t.rules[mode] }}</text>
          <text v-if="question.instruction" class="title" data-game-instruction="1">{{ question.instruction }}</text>
          <view v-if="mode === 'WORD_DEFENSE'" class="clock">
            <text>{{ board.seconds ? t.remaining + ' ' + board.seconds + ' ' + t.seconds : t.timeout }}</text>
            <view class="rail"><view :style="{ width: (board.seconds * 5) + '%' }" /></view>
          </view>
          <view v-if="mode === 'WORD_MATCH'" class="pairs">
            <view class="stack">
              <button v-for="(word, index) in question.words" :key="index" :data-game-word="index" :disabled="board.busy"
                :class="{ chosen: board.focus === index }" :aria-pressed="board.focus === index" @click="game.focus(index)">
                <text>{{ word }}</text>
                <text class="muted">{{ board.pairs[index] >= 0 ? question.labels[board.pairs[index]] : board.focus === index ? t.pairing : t.select }}</text>
              </button>
            </view>
            <view class="stack">
              <button v-for="(label, index) in question.labels" :key="index" :disabled="board.busy" :data-game-tile="index"
                :aria-pressed="board.pairs.includes(index)" @click="game.select(index)">
                <text>{{ label }}</text><AppIcon v-if="board.pairs.includes(index)" name="check" :size="16" />
              </button>
            </view>
          </view>
          <template v-else>
            <view v-if="mode !== 'WORD_DEFENSE'" class="line panel" :aria-label="t.chosen">
              <text v-if="!board.tiles.length" class="muted">{{ mode === 'SENTENCE_TRAIN' ? t.sentence : t.puzzle }}</text>
              <button v-for="tile in board.tiles" :key="tile" :disabled="board.busy" @click="game.select(tile)">{{ question.labels[tile] }}</button>
            </view>
            <view :class="mode === 'WORD_DEFENSE' ? 'stack' : 'line'">
              <button v-for="(label, index) in question.labels" :key="index" :disabled="board.busy" :data-game-tile="index"
                :class="{ chosen: board.tiles.includes(index) }" :aria-pressed="board.tiles.includes(index)" @click="game.select(index)">
                <text>{{ label }}</text><AppIcon v-if="board.tiles.includes(index)" name="check" :size="16" />
              </button>
            </view>
          </template>
          <view class="line">
            <button v-if="mode === 'SENTENCE_TRAIN' || mode === 'WORD_PUZZLE'" class="quiet" :disabled="board.busy || !board.tiles.length" @click="game.undo">{{ t.undo }}</button>
            <button class="quiet" :disabled="board.busy" @click="game.reset">{{ t.reset }}</button>
          </view>
          <button class="primary" data-game-submit="1" :disabled="!canAnswer" @click="game.send('ANSWER')">
            <AppIcon name="check" />{{ t.apply }}
          </button>
        </template>
      </view>
      <view class="row spread">
        <button class="quiet" :disabled="board.busy" data-game-leave="1" @click="game.abandon()">{{ t.abandon }}</button>
        <button class="quiet" :disabled="board.busy" data-game-refresh="1" :aria-label="t.read" @click="game.refresh"><AppIcon name="refresh" /></button>
      </view>
    </template>
    <text v-if="board.busy && round" role="status">{{ t.sending }}</text>
    <button class="quiet" data-game-back="1" @click="openUniPage('/pages/home/home')"><AppIcon name="home" />{{ t.back }}</button>
  </view>
</template>

<style scoped lang="scss">
.games,.sheet,.stack,.panel,.clock { display:flex; flex-direction:column; min-width:0; gap:var(--v2-space-3); line-height:1.55; overflow-wrap:anywhere; color:var(--v2-ink) }
.games { max-width:36rem; width:100%; margin-inline:auto; padding-bottom:var(--v2-space-12); font-size:var(--v2-text-md) }
.games .title { font-weight:700; font-size:var(--v2-text-md) }
.games .answer { font-size:var(--v2-text-lg) }
.games .muted { color:var(--v2-mut); font-size:var(--v2-text-sm) }
.sheet { background:var(--v2-card); border-radius:var(--v2-radius-lg); padding:var(--v2-space-4); box-shadow:var(--v2-shadow); border:1px solid var(--v2-line) }
.row,.line,.games button { display:flex; align-items:center; gap:var(--v2-space-2); min-width:0 }
.line { flex-flow:row wrap }
.spread { justify-content:space-between }
.games button { font:inherit; background:var(--v2-card); color:inherit; padding:var(--v2-space-2) var(--v2-space-3); margin:0; border:1px solid var(--v2-line); min-height:var(--v2-space-12); justify-content:center; border-radius:var(--v2-radius-md); line-height:1.4; overflow-wrap:anywhere }
.games button::after { border:none }
.games button[disabled] { opacity:.55 }
.games .primary { background:var(--v2-brand); color:var(--v2-inverse); font-weight:700 }
.games .quiet { padding-inline:var(--v2-space-2); color:var(--v2-brand); border:0; background:transparent }
.games .chosen { outline:2px solid currentColor; outline-offset:-2px; background:var(--v2-soft); color:var(--v2-brand) }
.games .menu { gap:0; padding-block:var(--v2-space-1) }
.menu button { text-align:left; border:0; border-radius:0; padding:var(--v2-space-4) 0; gap:var(--v2-space-4) }
.menu button + button { border-top:1px solid var(--v2-line) }
.menu .stack { flex:1; gap:var(--v2-space-1) }
.planet { width:var(--v2-space-12); height:var(--v2-space-12); color:var(--v2-brand); background:var(--v2-soft); border-radius:50%; display:grid; place-items:center; position:relative; flex:none }
.planet::after { content:''; position:absolute; width:117%; height:38%; border:1px solid currentColor; border-top-color:transparent; border-radius:50%; transform:rotate(-24deg) }
.menu button:nth-child(2) .planet { color:var(--v2-ok); background:var(--v2-ok-soft) }
.menu button:nth-child(3) .planet { color:var(--v2-warn); background:var(--v2-warn-soft) }
.menu button:nth-child(4) .planet { color:var(--v2-bad); background:var(--v2-bad-soft) }
.hero,.panel { background:var(--v2-grad-soft) }
.panel { padding:var(--v2-space-3); border-radius:var(--v2-radius-md) }
.panel.line { flex-flow:row wrap; min-height:var(--v2-space-12) }
.pairs { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:var(--v2-space-3) }
.pairs button { flex:1; min-height:4rem; flex-direction:column; gap:var(--v2-space-1); padding-inline:var(--v2-space-1) }
.rail { background:var(--v2-surface); border-radius:var(--v2-radius-pill); overflow:hidden }
.rail > view { height:var(--v2-space-2); background:var(--v2-brand) }
</style>
