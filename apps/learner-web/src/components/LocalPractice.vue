<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { SkillRepairLink } from '../../../../packages/domain/src/local-practice/repair-link'
import { localPracticeCopy } from '@englishflow/i18n/local-practice'
import { bindPractice, initialPractice } from '../../../../packages/domain/src/local-practice/session'
import { accountState, bindSkillAccount } from '../../../../packages/domain/src/local-practice/account'
import LocalSkillProgress from './LocalSkillProgress.vue'
import { pairQuestion } from '../../../../packages/domain/src/local-practice/pronunciation'
import { clockText, clockStatus } from '../../../../packages/domain/src/local-practice/study-clock'
import { modes, papers, writing, type Paper } from '../../../../packages/domain/src/local-practice/study'
import { lines, rates } from '../../../../packages/domain/src/local-practice/media'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
import { learnerI18n } from '../platform/v2-foundation'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ subject: string; section: string; repair?: SkillRepairLink }>()
const ui = useLearningUi()
const t = computed(() => localPracticeCopy(ui.locale.value))
const s = reactive(initialPractice(props.subject, props.section))
const account = reactive(accountState())
const { clock, media, pronunciation, choose, grade, matches, switchMode, reset, dispose, catalog } = bindPractice(s, path => apiClient.get(path), () => account.enabled)
const { study, media: sound } = s
const comparison = computed(grade)
const phoneme = computed(() => s.sounds?.items[s.selected])
const drill = computed(() => pairQuestion(s.sounds,s.drill))
const sheets = computed<Paper[]>(() => s.mode === 'exam' ? ['CET4', 'CET6'] : ['checkpoint'])
const title = (paper: Paper) => paper === 'checkpoint' ? t.value.checkpoint : paper
const skills = bindSkillAccount(account, (path,command,key) =>
  command ? apiClient.post(path,command,{headers:{'Idempotency-Key':key!}}) : apiClient.get(path))
const round = computed(() => account.state?.active)
const blocked = computed(() => account.busy || !account.state || !!account.error)
const latest = computed(() => account.state?.history[0])
const expanded = ref('')
const accountTicker = window.setInterval(() => { void skills.tick() },500)
function returnToRound() { switchMode(round.value?.paper === 'checkpoint' ? 'checkpoint' : 'exam') }
async function toggleAccount() {
  if (account.enabled) {
    expanded.value = ''
    media.erase()
    skills.leave()
    if (s.mode === 'sounds') await catalog()
    return
  }
  await skills.enter()
  if (round.value) returnToRound()
  else if (s.mode === 'sounds') await catalog()
}
onMounted(() => { if (props.repair) void toggleAccount() })
function submitWriting() {
  const reflection = study.reflections[s.task]
  if (reflection) void skills.send({action:'WRITING',exerciseIndex:s.task,text:study.drafts[s.task],reflection})
}
onBeforeUnmount(() => { window.clearInterval(accountTicker); skills.leave() })
onBeforeUnmount(dispose)
</script>

<template>
  <section class="v2-page lab" data-local-practice>
    <header><h1>{{ t.heading }}</h1><p>{{ account.enabled ? t.account.privacy : t.isolated }}</p></header>
    <div class="row" data-account-skills>
      <button :disabled="account.busy || !!study.round" data-skills-toggle @click="toggleAccount">
        {{ account.enabled ? t.account.leave : t.account.enter }}
      </button>
      <button v-if="account.enabled" :disabled="account.busy" data-skills-refresh @click="skills.refresh()">
        {{ account.error ? t.account.retry : t.account.read }}
      </button>
      <button v-if="round && s.mode !== 'exam' && s.mode !== 'checkpoint'" @click="returnToRound">
        {{ t.account.inProgress }} · {{ account.seconds }} s
      </button>
      <p v-if="account.error" role="alert">{{ t.account[account.error] }}</p>
      <p v-else-if="account.busy" role="status">{{ t.loading }}</p>
      <p v-else-if="account.enabled && latest && account.lastSaved === latest.attemptId" data-skills-saved role="status">
        {{ t.account.saved }} · {{ t.account[latest.activity] }} ·
        {{ latest.matched === undefined ? latest.correct + ' / 4' : latest.matched ? t.match : t.account.mismatch }}
      </p>
    </div>
    <section class="clock" data-study-clock :data-clock-phase="s.clock.phase" :aria-label="t.time.title">
      <div class="row">
        <strong>{{ t.time.title }} · <span data-clock-time>{{ clockText(s.clock.confirmedMs) }}</span></strong>
        <span role="status">{{ t.time[clockStatus(s.clock)] }}</span>
        <button v-if="s.clock.phase === 'idle'" class="primary" data-clock-start @click="clock.start()">{{ t.time.start }}</button>
        <template v-else>
          <button v-if="s.clock.phase === 'running'" data-clock-pause @click="clock.pause()">{{ t.time.pause }}</button>
          <button v-if="s.clock.phase === 'paused'" data-clock-resume @click="clock.resume()">{{ t.time.resume }}</button>
          <button v-if="s.clock.phase !== 'ended'" data-clock-stop @click="clock.stop()">{{ t.time.stop }}</button>
          <button v-else class="primary" data-clock-download @click="clock.download()">{{ t.time.download }}</button>
          <button data-clock-clear @click="clock.clear()">{{ t.time.clear }}</button>
        </template>
      </div>
      <p>{{ t.time.note }}</p>
      <p v-if="s.clock.downloadFailed" role="alert">{{ t.time.downloadFailed }}</p>
    </section>
    <nav class="row" :aria-label="t.heading">
      <button v-for="mode in modes" :data-skills-mode="mode" :key="mode" :aria-pressed="s.mode === mode" @click="switchMode(mode)">{{ t[mode] }}</button>
    </nav>
    <p v-if="study.storageFailed" role="status">{{ t.offline }}</p>
    <article v-if="s.mode === 'listen' || s.mode === 'speak'" class="info-card sheet">
      <div class="row">
        <h2>{{ t[s.mode] }} · {{ sound.index + 1 }} / {{ lines.length }}</h2>
        <button data-skills-pack :disabled="sound.recording" @click="media.selectPack">{{ t.selectPack }}</button>
      </div>
      <p v-if="!sound.ready">{{ t.needsPack }}</p>
      <div class="row">
        <button v-for="(_, i) in lines" :key="i" :aria-pressed="sound.index === i" @click="choose(i)">{{ i + 1 }}</button>
        <button v-if="s.mode === 'listen'" @click="s.caption = !s.caption">{{ s.caption ? t.hide : t.show }}</button>
      </div>
      <strong v-if="s.caption || s.mode === 'speak' || s.checked" class="sample">{{ lines[sound.index] }}</strong>
      <template v-if="sound.ready">
        <progress :value="sound.position" :max="sound.end" :aria-label="t.play" />
        <div class="row">
          <button data-skills-play class="primary" @click="sound.playing ? media.pause() : media.play()"><AppIcon name="headphones" :size="18" /> {{ sound.playing ? t.pause : t.play }}</button>
          <button :aria-pressed="sound.loop" @click="sound.loop = !sound.loop">{{ t.loop }}</button>
          <button @click="media.mark('a')">{{ t.markA }} {{ sound.start.toFixed(1) }}</button>
          <button @click="media.mark('b')">{{ t.markB }} {{ sound.end.toFixed(1) }}</button>
          <button @click="media.mark('all')">{{ t.reset }}</button>
        </div>
        <div class="row"><span>{{ t.rate }}</span>
          <button v-for="rate in rates" :key="rate" :aria-pressed="sound.rate === rate" @click="media.setRate(rate)">{{ rate }}×</button>
        </div>
      </template>
      <p v-if="sound.status" role="alert">{{ t[sound.status] }}</p>
      <template v-if="s.mode === 'listen'">
        <label>{{ t.dictate }}<textarea v-model="s.dictation" rows="3" maxlength="1000" @input="s.checked = false" /></label>
        <div class="row">
          <button class="primary" :disabled="!s.dictation.trim()" @click="s.checked = true">{{ t.compare }}</button>
          <button v-if="account.enabled" :disabled="blocked || !s.dictation.trim()" data-skills-dictation
            @click="s.checked = true; skills.send({action:'DICTATION',exerciseIndex:sound.index,text:s.dictation})">{{ t.account.text }}</button>
          <button @click="choose((sound.index + 1) % lines.length)">{{ t.next }}</button>
        </div>
        <div v-if="s.checked" class="note" role="status">
          <strong v-if="comparison.matches">{{ t.match }}</strong>
          <p v-if="comparison.missing.length">{{ t.missing }} · {{ comparison.missing.join(', ') }}</p>
          <p v-if="comparison.extra.length">{{ t.extra }} · {{ comparison.extra.join(', ') }}</p>
        </div>
      </template>
      <template v-else>
        <p>{{ t.privacy }}</p>
        <div class="row">
          <template v-if="sound.asking || sound.recording">
            <strong :data-skills-live="sound.recording" role="status">{{ sound.asking ? t.asking : t.live }}</strong>
            <button data-skills-stop class="primary" @click="sound.asking ? media.suspend() : media.stop()">{{ t.stop }}</button>
          </template>
          <template v-else>
            <button data-skills-record class="primary" @click="media.record(false)"><AppIcon name="mic" :size="18" />{{ t.record }}</button>
            <button data-skills-shadow :disabled="!sound.ready" @click="media.record(true)">{{ t.shadow }}</button>
          </template>
          <button data-skills-replay v-if="sound.recorded" @click="sound.replaying ? media.pause() : media.replay()">{{ sound.replaying ? t.pause : t.replay }}</button>
          <button data-skills-erase v-if="sound.recorded" @click="media.erase()">{{ t.erase }}</button>
        </div>
        <template v-if="account.enabled && sound.recorded && !round">
          <p v-if="sound.reflected" role="status" data-speak-saved>{{ t.account.reflected }}</p>
          <p v-else-if="!sound.heard">{{ t.account.hearFirst }}</p>
          <template v-else>
            <p>{{ t.account.selfCheck }}</p>
            <div class="row">
              <button data-speak-again :disabled="blocked || sound.replaying" @click="skills.reflect(sound,'again')">{{ t.account.retrySpeech }}</button>
              <button data-speak-done class="primary" :disabled="blocked || sound.replaying" @click="skills.reflect(sound,'done')">{{ t.account.fluent }}</button>
            </div>
          </template>
        </template>
      </template>
    </article>
    <article v-else-if="s.mode === 'sounds'" class="info-card sheet">
      <h2>{{ t.sounds }} · {{ account.enabled ? t.soundsLab.sample : 'EN_48_PHASE1' }}</h2>
      <p v-if="s.loading" role="status">{{ t.loading }}</p>
      <template v-else-if="s.sounds && phoneme">
        <div class="row">
          <button v-for="(item,i) in s.sounds.items" :data-skills-sound="i" :key="item.phonemeId" :aria-pressed="s.selected === i" @click="pronunciation.stop(); s.selected = i">{{ item.symbol }}</button>
        </div>
        <div class="row note">
          <svg viewBox="0 0 120 74" width="150" :aria-label="t.mouth" role="img">
            <ellipse cx="60" cy="37" :rx="50 - phoneme.mouthProfile.lipRound*26" :ry="13 + phoneme.mouthProfile.jawOpen*19" fill="none" stroke="currentColor" stroke-width="3"/>
            <ellipse cx="60" :cy="41-phoneme.mouthProfile.tongueHeight*9" rx="16" ry="7" fill="currentColor" />
          </svg>
          <div><strong class="sample">{{ phoneme.symbol }} · {{ phoneme.exampleWord }}</strong>
            <p>{{ phoneme.mouthProfile.voicing ? t.voiced : t.unvoiced }} · {{ t.open }} {{ phoneme.mouthProfile.jawOpen }} · {{ t.tongue }} {{ phoneme.mouthProfile.tongueHeight }}</p>
          </div>
        </div>
        <p>{{ t.soundsLab.groups }}</p>
        <p>{{ t.soundsLab.note }}</p>
        <div class="row">
          <button data-skills-example @click="pronunciation.speak(phoneme.exampleWord)">{{ t.soundsLab.example }}</button>
          <button v-if="s.drill.voice === 'speaking'" @click="pronunciation.stop()">{{ t.stop }}</button>
          <p role="status" :data-local-voice="s.drill.voice">{{ t.soundsLab[s.drill.voice] }}</p>
        </div>
        <div v-if="drill" class="sheet note" data-skills-pair>
          <strong class="sample">{{ drill.word }} · {{ t.soundsLab.question }}</strong>
          <div class="row">
            <button @click="pronunciation.speak(drill.word)">{{ t.soundsLab.listen }}</button>
            <button v-for="option in drill.options" :key="option.phonemeId" data-skills-pair-choice
              :disabled="drill.matched !== null" :aria-pressed="s.drill.choice === option.phonemeId"
              @click="pronunciation.answer(option.phonemeId)">{{ option.symbol }}</button>
          </div>
          <p v-if="drill.matched !== null" role="status" data-skills-pair-result>
            {{ drill.matched ? t.soundsLab.right : t.soundsLab.wrong }} · {{ drill.correct.symbol }} · {{ drill.correct.exampleWord }}
          </p>
          <button @click="pronunciation.next()">{{ t.soundsLab.next }}</button>
        </div>
        <p v-else>{{ t.soundsLab.noPairs }}</p>
        <h3 v-if="s.sounds.pairs.length">{{ t.pairs }}</h3>
        <div v-for="pair in s.sounds.pairs" :key="pair.pairId" class="row">
          <button @click="s.selected = s.sounds.items.findIndex(item => item.phonemeId === pair.leftPhonemeId)">{{ pair.leftWord }}</button> ↔
          <button @click="s.selected = s.sounds.items.findIndex(item => item.phonemeId === pair.rightPhonemeId)">{{ pair.rightWord }}</button>
        </div>
      </template>
      <div v-else class="row"><p role="status">{{ t.catalogMissing }}</p><button @click="catalog">{{ t.retry }}</button></div>
    </article>
    <article v-else-if="s.mode === 'write'" class="info-card sheet">
      <div class="row"><button v-for="(name,i) in t.activities" :key="i" :aria-pressed="s.task === i" @click="s.task = i; s.showReference = false">{{ name }}</button></div>
      <h2>{{ t.prompts[s.task] }}</h2>
      <label>{{ t.draft }}<textarea :value="study.drafts[s.task]" maxlength="1000" rows="5" @input="study.write(s.task, ($event.target as HTMLTextAreaElement).value); s.showReference = false"/></label>
      <div class="row"><button data-skills-compare class="primary" :disabled="!study.drafts[s.task].trim()" @click="s.showReference = true">{{ t.compare }}</button>
        <button @click="study.write(s.task, ''); s.showReference = false">{{ t.rewrite }}</button>
      </div>
      <div v-if="s.showReference" class="note sheet">
        <strong>{{ matches() ? t.match : t.answer }}</strong>
        <p v-for="example in writing[s.task]" :key="example">{{ example }}</p><p>{{ t.self }}</p>
        <div class="row">
          <button :aria-pressed="study.reflections[s.task] === 'again'" @click="study.reflect(s.task, 'again')">{{ t.again }}</button>
          <button data-skills-reflect :aria-pressed="study.reflections[s.task] === 'done'" @click="study.reflect(s.task, 'done')">{{ t.done }}</button>
        </div>
      </div>
      <p v-if="study.reflections[s.task]" role="status">{{ t.reflected }} · {{ study.reflections[s.task] === 'done' ? t.done : t.again }}</p>
      <button v-if="account.enabled && study.reflections[s.task]" data-skills-writing class="primary"
        :disabled="blocked || !study.drafts[s.task].trim()" @click="submitWriting">{{ t.account.writing }}</button>
    </article>
    <article v-else-if="account.enabled" class="info-card sheet" data-account-paper>
      <h2 class="heading">{{ round ? t.account[round.paper] : t[s.mode] }}</h2>
      <template v-if="round">
        <strong class="timer" data-skills-remaining>{{ t.remaining }} · {{ account.seconds }} s</strong>
        <div v-if="round.status === 'PAUSED'" class="row">
          <p role="status">{{ t.account.paused }}</p>
          <button class="primary" :disabled="blocked" data-skills-resume @click="skills.forRound('RESUME')">{{ t.account.resume }}</button>
        </div>
        <p v-else-if="account.seconds === 0" role="status">{{ t.account.finished }}</p>
        <template v-else>
          <button :disabled="blocked" data-skills-pause @click="skills.forRound('PAUSE')">{{ t.pause }}</button>
          <div v-for="(q,i) in round.questions" :key="i" class="note sheet" :data-skills-question="i">
            <strong>{{ i+1 }}. {{ q.stem }}</strong>
            <div class="row">
              <button v-for="(option,j) in q.options" :key="j" :disabled="blocked" :data-skills-option="j"
                :aria-pressed="round.selections[i] === j" @click="skills.forRound('CHOOSE',i,j)">{{ option }}</button>
            </div>
          </div>
          <button class="primary" :disabled="blocked" data-skills-submit @click="skills.forRound('SUBMIT')">{{ t.account.submit }}</button>
        </template>
      </template>
      <template v-else-if="account.state">
        <p>{{ t.account.clock }}</p>
        <p v-if="s.mode === 'checkpoint' && !account.state.unlocked">{{ t.locked }}</p>
        <div class="row">
          <button v-for="paper in sheets" :key="paper" class="primary" :data-skills-start="paper"
            :disabled="blocked || (paper === 'checkpoint' && !account.state.unlocked)"
            @click="skills.send({action:'START',paper})">{{ t.paper }} · {{ t.account[paper] }}</button>
        </div>
        <div v-if="latest?.review" class="note sheet" data-skills-result>
          <strong>{{ t.account[latest.activity] }} · {{ latest.correct }} / {{ latest.total }}</strong>
          <p v-if="latest.expired">{{ t.account.expired }}</p>
          <p>{{ latest.weak?.length ? t.focus : t.noWeak }} {{ latest.weak?.map(skill => t[skill]).join(' · ') }}</p>
          <p v-for="q in latest.review.filter(q => !q.correct)" :key="q.stem">{{ q.stem }} · {{ t.answer }} · {{ q.reference }}</p>
        </div>
        <button v-if="account.state.unlocked && s.mode === 'exam'" @click="switchMode('checkpoint')">{{ t.nextStep }}</button>
      </template>
    </article>
    <article v-else class="info-card sheet">
      <h2>{{ study.round ? title(study.round.paper) : t[s.mode] }}</h2>
      <template v-if="study.round">
        <strong class="timer">{{ t.remaining }} · {{ study.seconds }} s</strong>
        <fieldset v-for="(index,i) in study.round.order" :key="index">
          <legend>{{ i + 1 }}. {{ papers[study.round.paper][index].stem }}</legend>
          <div class="row"><button v-for="(option, choice) in papers[study.round.paper][index].options" :key="choice"
            :aria-pressed="study.round.answers[i] === choice" @click="study.choose(i, choice)">{{ option }}</button></div>
        </fieldset>
        <button class="primary" @click="study.submit()">{{ t.submit }}</button>
      </template>
      <template v-else>
        <p v-if="s.mode === 'checkpoint' && !study.unlocked">{{ t.locked }}</p>
        <p>{{ t.clock }}</p>
        <div class="row">
          <button v-for="sheet in sheets" :key="sheet" class="primary" :disabled="sheet === 'checkpoint' && !study.unlocked" @click="study.start(sheet)">{{ t.paper }} · {{ title(sheet) }}</button>
        </div>
        <div v-if="study.latest" class="note sheet" role="status">
          <strong>{{ t.result }} · {{ title(study.latest.paper) }} · {{ study.latest.correct }}/4</strong>
          <p>{{ study.latest.weak.length ? t.focus : t.noWeak }} {{ study.latest.weak.map(skill => t[skill]).join(' · ') }}</p>
          <template v-for="(index,i) in study.latest.order" :key="index">
            <p v-if="papers[study.latest.paper][index].options[study.latest.answers[i]] !== papers[study.latest.paper][index].reference">
              {{ papers[study.latest.paper][index].stem }} · {{ t.answer }} · {{ papers[study.latest.paper][index].reference }}
            </p>
          </template>
          <button v-if="study.unlocked && s.mode === 'exam'" @click="switchMode('checkpoint')">{{ t.nextStep }}</button>
        </div>
        <h3 v-if="study.history.length">{{ t.history }}</h3>
        <p v-for="result in study.history" :key="result.id">{{ title(result.paper) }} · {{ learnerI18n.formatDate(result.submitted, { dateStyle: 'short', timeStyle: 'short' }) }} · {{ result.correct }}/4</p>
      </template>
    </article>
    <LocalSkillProgress v-if="account.enabled && account.state && !round" :revision="account.state.revision"
      :target="repair" :mistakes-only="!!repair" @saved="skills.refresh()" />
    <article v-if="account.enabled && account.state" class="info-card sheet" data-skills-history>
      <h2 class="heading">{{ t.account.history }}</h2>
      <p v-if="!account.state.history.length && !account.state.speaking?.length">{{ t.account.empty }}</p>
      <div v-for="note in account.state.speaking" :key="note.attemptId" data-speak-entry class="row">
        <p>{{ learnerI18n.formatDate(note.completedAt, { dateStyle:'short', timeStyle:'short' }) }}
          · {{ t.account[note.activity] }} {{ note.exerciseIndex + 1 }}
          · {{ note.reflection === 'done' ? t.account.fluent : t.account.retrySpeech }}</p>
      </div>
      <div v-for="row in account.state.history" :key="row.attemptId" data-skill-result>
        <div class="row">
          <p>
            {{ learnerI18n.formatDate(row.completedAt, { dateStyle:'short', timeStyle:'short' }) }} · {{ t.account[row.activity] }}
            {{ row.exerciseIndex === undefined ? '' : row.exerciseIndex + 1 }} ·
            {{ row.matched === undefined ? row.correct + ' / 4' : row.matched ? t.match : t.account.mismatch }}
            {{ row.reflection ? ' · ' + t[row.reflection] : '' }}
          </p>
          <button v-if="row.review" data-skills-details :aria-expanded="expanded === row.attemptId"
            @click="expanded = expanded === row.attemptId ? '' : row.attemptId">{{ t.account.details }}</button>
        </div>
        <div v-if="expanded === row.attemptId && row.review" class="note" data-skills-detail>
          <p v-for="item in row.review" :key="item.stem">
            {{ item.correct ? '✓' : '×' }} · {{ t[item.skill] }} · {{ item.stem }} · {{ t.answer }} · {{ item.reference }}
          </p>
        </div>
      </div>
    </article>
    <button v-if="!study.round" class="clear" @click="reset()">{{ account.enabled ? t.account.localOnly : t.clear }}</button>
  </section>
</template>

<style scoped>
.lab, .sheet { display:grid; gap:18px; min-width:0; }
.lab { max-width:960px; margin-inline:auto; color:var(--v2-ink); }
.lab :is(h1,h2,h3,p) { margin:0; overflow-wrap:anywhere; }
.lab p { line-height:1.7; color:var(--v2-mut); }
.row { display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
.clock { display:grid; gap:8px; padding:14px 18px; background:var(--v2-card); border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); font-variant-numeric:tabular-nums; }
.clock p { font-size:var(--v2-text-sm); }
.sheet { padding:clamp(16px,3vw,32px); }
.sample { font-size:clamp(19px,2vw,26px); line-height:1.5; }
.lab button, .lab textarea { color:inherit; font:inherit; padding:10px 16px; border:1px solid var(--v2-line); background:var(--v2-card); border-radius:var(--v2-radius-lg); }
.lab button { display:inline-flex; gap:6px; min-height:44px; align-items:center; justify-content:center; font-weight:600; cursor:pointer; }
.lab button[aria-pressed="true"], .lab .primary { border-color:var(--v2-brand); color:var(--v2-brand); background:var(--v2-soft); }
.lab button[aria-pressed="true"] { box-shadow:inset 0 0 0 1px currentColor; }
.lab button:disabled { opacity:.6; cursor:default; }
.lab button[data-skills-option], .lab [data-account-skills] button { max-inline-size:100%; white-space:normal; overflow-wrap:anywhere; }
.lab textarea,.lab progress { width:100%; box-sizing:border-box; margin-top:10px; accent-color:var(--v2-brand); }
.lab fieldset { margin:0; min-width:0; padding:12px 0; border:0; }
.lab legend { font-weight:600; line-height:1.6; }
.note,.timer { background:var(--v2-soft); padding:16px; border-radius:var(--v2-radius-lg); }
.timer { position:sticky; top:12px; z-index:1; }
.clear { justify-self:end; }
</style>
