<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { localGameCopy } from '@englishflow/i18n/local-game'
import { answerOf, bindGame, gameCodes, initialGame } from '../../../../packages/domain/src/local-game/session'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
import AppIcon from './AppIcon.vue'
import LocalGameMark from './LocalGameMark.vue'
import LocalGameGrowth from './LocalGameGrowth.vue'

const ui = useLearningUi()
const t = computed(() => localGameCopy(ui.locale.value))
const board = reactive(initialGame())
const game = bindGame(board, (path, command, key) => command
  ? apiClient.post(path, command, { headers: { 'Idempotency-Key': key! } }) : apiClient.get(path))
const round = computed(() => board.current)
const mode = computed(() => round.value?.gameCode)
const question = computed(() => round.value?.challenge)
const available = computed(() => answerOf(board) !== undefined && !board.busy)
const menu = computed(() => ['EMPTY', 'ABANDONED', 'FINISHED'].includes(round.value?.state ?? ''))
const ticker = window.setInterval(game.tick, 250)
onMounted(game.refresh)
onBeforeUnmount(() => { window.clearInterval(ticker); game.dispose() })
</script>

<template>
  <section class="v2-page games" data-local-games :data-round-state="round?.state" :aria-busy="board.busy">
    <header class="row top">
      <div><h1>{{ t.heading }}</h1><p>{{ t.intro }}</p></div>
      <RouterLink :to="{ name:'home' }" data-game-back>{{ t.back }} <AppIcon name="arrow" /></RouterLink>
    </header>
    <div v-if="board.error" class="sheet row" role="alert">
      <strong>{{ t.errors[board.error] }}</strong>
      <button type="button" data-game-retry @click="game.refresh">{{ board.error === 'stale' ? t.read : t.retry }}</button>
    </div>
    <p v-else-if="!round" role="status">{{ t.loading }}</p>
    <template v-else>
      <section v-if="mode && round.state === 'FINISHED'" class="sheet finish" data-game-result>
        <LocalGameMark :code="mode" />
        <div>
          <h2>{{ t.modes[mode] }} · {{ round.passed ? t.passed : t.tryAgain }}</h2>
          <p>{{ t.accuracy }} {{ round.correct }} / {{ round.total }}<template v-if="round.xp != null"> · {{ t.xp }} +{{ round.xp }}</template></p>
        </div>
        <button class="primary" :disabled="board.busy" data-game-replay @click="game.send('START', mode)">{{ t.replay }}</button>
      </section>
      <section v-if="menu" class="menu" :aria-label="t.menu">
        <button v-for="code in gameCodes" :key="code" class="choice" :data-game-start="code" :disabled="board.busy" @click="game.send('START', code)">
          <LocalGameMark :code="code" />
          <span><strong>{{ t.modes[code] }}</strong><small>{{ t.rules[code] }}</small></span>
          <AppIcon name="chevron" />
        </button>
      </section>
      <section v-else-if="mode" class="sheet" :class="{ paused: round.state === 'PAUSED' }">
        <div class="row top">
          <div class="row"><LocalGameMark :code="mode" /><h2>{{ t.modes[mode] }}</h2></div>
          <div class="row">
            <span>{{ t.question }} {{ round.position }} / {{ round.total }}</span>
            <span>{{ t.accuracy }} {{ round.correct }}</span>
            <button v-if="round.state === 'RUNNING'" :disabled="board.busy" data-game-pause @click="game.send('PAUSE')">{{ t.pause }}</button>
          </div>
        </div>
        <div v-if="board.confirm" class="panel" role="group" :aria-label="t.dialog">
          <strong>{{ t.confirm }}</strong><div class="row">
            <button @click="board.confirm = false">{{ t.cancel }}</button>
            <button class="destructive" :disabled="board.busy" data-game-quit @click="game.abandon()">{{ t.quit }}</button>
          </div>
        </div>
        <div v-else-if="round.state === 'PAUSED'" class="panel">
          <strong>{{ t.paused }}</strong><p>{{ t.pauseNote }}</p>
          <div><button class="primary" :disabled="board.busy" data-game-resume @click="game.send('RESUME')">{{ t.resume }}</button></div>
        </div>
        <div v-else-if="round.state === 'FEEDBACK' && round.feedback" class="panel" role="status" data-game-feedback>
          <h2 :class="{ destructive: !round.feedback.correct }">{{ round.feedback.late ? t.late : round.feedback.correct ? t.correct : t.missed }}</h2>
          <span>{{ t.reference }}</span><strong>{{ round.feedback.correction }}</strong>
          <div><button class="primary" :disabled="board.busy" data-game-next @click="game.send('NEXT')">
            {{ round.position === round.total ? t.finish : t.next }} <AppIcon name="arrow" />
          </button></div>
        </div>
        <template v-else-if="question && round.state === 'RUNNING'">
          <div><p>{{ t.rules[mode] }}</p>
            <strong v-if="question.instruction" data-game-instruction>{{ question.instruction }}</strong>
          </div>
          <div v-if="mode === 'WORD_DEFENSE'" class="timer">
            <p>{{ board.seconds ? t.remaining + ' ' + board.seconds + ' ' + t.seconds : t.timeout }}</p>
            <progress max="20" :value="board.seconds" :aria-label="t.remaining" />
          </div>
          <div v-else-if="mode === 'WORD_MATCH'" class="row">
            <button v-for="(word,i) in question.words" :key="i" class="word" :data-game-word="i"
              :disabled="board.busy" :aria-pressed="board.focus === i" @click="game.focus(i)">
              <strong>{{ word }}</strong><small>{{ board.pairs[i] >= 0 ? question.labels[board.pairs[i]] : board.focus === i ? t.pairing : t.select }}</small>
            </button>
          </div>
          <div v-else class="row track" :class="{ letters: mode === 'WORD_PUZZLE' }" :aria-label="t.chosen">
            <p v-if="!board.tiles.length">{{ mode === 'SENTENCE_TRAIN' ? t.sentence : t.puzzle }}</p>
            <button v-for="index in board.tiles" :key="index" :disabled="board.busy" @click="game.select(index)">{{ question.labels[index] }}</button>
          </div>
          <div class="row tiles">
            <button v-for="(label,i) in question.labels" :key="i" :data-game-tile="i" :disabled="board.busy"
              :aria-pressed="board.tiles.includes(i) || board.pairs.includes(i)" @click="game.select(i)">
              <span>{{ label }}</span>
              <AppIcon v-if="board.tiles.includes(i) || board.pairs.includes(i)" name="check" :size="16" />
            </button>
          </div>
          <div class="row">
            <button v-if="mode === 'WORD_PUZZLE' || mode === 'SENTENCE_TRAIN'" :disabled="board.busy || !board.tiles.length" @click="game.undo">{{ t.undo }}</button>
            <button :disabled="board.busy" @click="game.reset">{{ t.reset }}</button>
            <button class="primary push" :disabled="!available" data-game-submit @click="game.send('ANSWER')">{{ t.apply }} <AppIcon name="arrow" /></button>
          </div>
        </template>
        <footer v-if="!board.confirm" class="row top">
          <button class="quiet" :disabled="board.busy" data-game-leave @click="board.confirm = true">{{ t.leave }}</button>
          <button class="quiet" :disabled="board.busy" data-game-refresh @click="game.refresh">{{ t.read }}</button>
        </footer>
      </section>
      <LocalGameGrowth v-if="menu" :locked="board.busy || !!board.error" @play="game.send('START', $event)" />
      <p v-if="board.busy" role="status">{{ t.sending }}</p>
    </template>
  </section>
</template>

<style scoped>
.games,.sheet,.panel { display:grid; min-width:0; gap:var(--v2-space-5); color:var(--v2-ink); line-height:1.55; overflow-wrap:anywhere }
.games { max-width:64rem; margin-inline:auto }
.games :is(h1,h2,p) { margin:0 }
.games h1 { font-size:var(--v2-text-xl) }
.games :is(h2,strong) { font-size:var(--v2-text-lg) }
.games :is(small,p,.quiet) { display:block; color:var(--v2-mut); font-size:var(--v2-text-sm) }
.games a,.games button,.row,.finish { display:flex; flex-wrap:wrap; align-items:center; gap:var(--v2-space-3) }
.games a { color:var(--v2-brand) }
.games button { justify-content:center; min-height:var(--v2-space-12); gap:var(--v2-space-2); color:inherit; font:inherit; padding:var(--v2-space-2) var(--v2-space-4); border-radius:var(--v2-radius-md); background:var(--v2-card); border:1px solid var(--v2-line); cursor:pointer }
.games button:disabled { cursor:default; opacity:.56 }
.games button:focus-visible { outline:2px solid var(--v2-brand); outline-offset:var(--v2-space-1) }
.games button:hover:not(:disabled),.games button[aria-pressed=true] { border-color:var(--v2-brand); background:var(--v2-soft); color:var(--v2-brand) }
.games button[aria-pressed=true] { box-shadow:inset 0 0 0 1px currentColor }
.games .primary { color:var(--v2-inverse); background:var(--v2-brand); font-weight:700 }
.games .quiet { border:0; padding-inline:0; background:transparent }
.games .destructive { color:var(--v2-bad) }
.games .sheet,.games .choice { background:var(--v2-card); border-radius:var(--v2-radius-lg); border:1px solid var(--v2-line); padding:var(--v2-space-6); box-shadow:var(--v2-shadow) }
.games .menu { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:var(--v2-space-4) }
.games .choice { text-align:left; flex-wrap:nowrap; gap:var(--v2-space-4); justify-content:start }
.choice span { flex:1 }
.choice:nth-child(2) .game-mark { color:var(--v2-ok) }
.choice:nth-child(3) .game-mark { color:var(--v2-warn) }
.choice:nth-child(4) .game-mark { color:var(--v2-info) }
.games .panel,.games .track { background:var(--v2-soft); border-radius:var(--v2-radius-lg); padding:var(--v2-space-5) }
.games .panel { gap:var(--v2-space-3) }
.games .track { min-height:6rem; align-content:center }
.games .letters { gap:var(--v2-space-1) }
.games .letters button { min-width:2em; padding-inline:var(--v2-space-2) }
.games .word { display:grid; min-width:0; flex:1; gap:var(--v2-space-1) }
.games .tiles button { font-size:var(--v2-text-lg) }
.games .timer progress { width:100%; accent-color:var(--v2-brand) }
.top,.games .finish { justify-content:space-between }
.push { margin-inline-start:auto }
footer { border-top:1px solid var(--v2-line); padding-top:var(--v2-space-2) }
@media (max-width:54rem) { .games .menu { grid-template-columns:minmax(0,1fr) } .games .sheet,.games .choice { padding:var(--v2-space-4) } }
</style>
