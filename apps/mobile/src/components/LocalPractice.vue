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
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
import { mobileI18n } from '../platform/v2-foundation'
import MobilePageHeader from './MobilePageHeader.vue'

const props = defineProps<{ subject: string; section: string; repair?: SkillRepairLink }>()
const t = computed(() => localPracticeCopy(b10UiLocale.value))
const s = reactive(initialPractice(props.subject, props.section))
const account = reactive(accountState())
const { clock, media, pronunciation, choose, grade, matches, switchMode, reset, dispose, catalog } = bindPractice(s, path => mobileApiClient.request(path), () => account.enabled)
const { study, media: sound } = s
const comparison = computed(grade)
const phoneme = computed(() => s.sounds?.items[s.selected])
const drill = computed(() => pairQuestion(s.sounds,s.drill))
const mouth = computed(() => phoneme.value?.mouthProfile)
const sheets = computed<Paper[]>(() => s.mode === 'exam' ? ['CET4', 'CET6'] : ['checkpoint'])
const title = (paper: Paper) => paper === 'checkpoint' ? t.value.checkpoint : paper
const skills = bindSkillAccount(account, (path,command,key) =>
  mobileApiClient.request(path, command ? {method:'POST', data:command, header:{'Idempotency-Key':key!}} : {}))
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
function selectSymbol(id: number) {
  if (s.sounds) s.selected = s.sounds.items.findIndex(item => item.phonemeId === id)
}
function write(event: { detail: { value: string } }) {
  study.write(s.task, event.detail.value)
  s.showReference = false
}
onBeforeUnmount(dispose)
</script>

<template>
  <view class="lab" data-local-practice>
    <MobilePageHeader tone="gold" page="not-open" :title="t[s.mode]" :show-settings="false" />
    <text role="heading" class="heading">{{ t.heading }}</text>
    <text class="muted">{{ account.enabled ? t.account.privacy : t.isolated }}</text>
    <view class="row" data-account-skills>
      <button :disabled="account.busy || !!study.round" data-skills-toggle @click="toggleAccount">
        {{ account.enabled ? t.account.leave : t.account.enter }}
      </button>
      <button v-if="account.enabled" :disabled="account.busy" data-skills-refresh @click="skills.refresh()">
        {{ account.error ? t.account.retry : t.account.read }}
      </button>
      <button v-if="round && s.mode !== 'exam' && s.mode !== 'checkpoint'" @click="returnToRound">
        {{ t.account.inProgress }} · {{ account.seconds }} s
      </button>
      <text v-if="account.error" role="alert">{{ t.account[account.error] }}</text>
      <text v-else-if="account.busy" role="status">{{ t.loading }}</text>
      <text v-else-if="account.enabled && latest && account.lastSaved === latest.attemptId" data-skills-saved role="status">
        {{ t.account.saved }} · {{ t.account[latest.activity] }} ·
        {{ latest.matched === undefined ? latest.correct + ' / 4' : latest.matched ? t.match : t.account.mismatch }}
      </text>
    </view>
    <view class="sheet clock" data-study-clock :data-clock-phase="s.clock.phase">
      <view class="row">
        <text>{{ t.time.title }} · <text data-clock-time>{{ clockText(s.clock.confirmedMs) }}</text></text>
        <text class="muted" role="status">{{ t.time[clockStatus(s.clock)] }}</text>
      </view>
      <view class="row">
        <button v-if="s.clock.phase === 'idle'" class="primary" data-clock-start @click="clock.start()">{{ t.time.start }}</button>
        <template v-else>
          <button v-if="s.clock.phase === 'running'" data-clock-pause @click="clock.pause()">{{ t.time.pause }}</button>
          <button v-if="s.clock.phase === 'paused'" data-clock-resume @click="clock.resume()">{{ t.time.resume }}</button>
          <button v-if="s.clock.phase !== 'ended'" data-clock-stop @click="clock.stop()">{{ t.time.stop }}</button>
          <button v-else class="primary" data-clock-download @click="clock.download()">{{ t.time.download }}</button>
          <button data-clock-clear @click="clock.clear()">{{ t.time.clear }}</button>
        </template>
      </view>
      <text class="muted">{{ t.time.note }}</text>
      <text v-if="s.clock.downloadFailed" role="alert">{{ t.time.downloadFailed }}</text>
    </view>
    <view class="tabs">
      <button v-for="mode in modes" :data-skills-mode="mode" :key="mode" :class="{ chosen: s.mode === mode }" :aria-pressed="s.mode === mode" @click="switchMode(mode)">{{ t[mode] }}</button>
    </view>
    <text v-if="study.storageFailed" role="status">{{ t.offline }}</text>
    <view v-if="s.mode === 'listen' || s.mode === 'speak'" class="sheet">
      <view class="row">
        <text class="heading">{{ t[s.mode] }} · {{ sound.index + 1 }}/{{ lines.length }}</text>
        <button data-skills-pack :disabled="sound.recording" @click="media.selectPack()">{{ t.selectPack }}</button>
      </view>
      <text v-if="!sound.ready" class="muted">{{ t.needsPack }}</text>
      <view class="row">
        <button v-for="(line,i) in lines" :key="line" :aria-pressed="sound.index === i" :class="{chosen:sound.index === i}" @click="choose(i)">{{ i + 1 }}</button>
        <button v-if="s.mode === 'listen'" @click="s.caption = !s.caption">{{ s.caption ? t.hide : t.show }}</button>
      </view>
      <text v-if="s.caption || s.checked || s.mode === 'speak'" class="sample">{{ lines[sound.index] }}</text>
      <template v-if="sound.ready">
        <view class="timeline"><view :style="{width: Math.min(100, sound.position / sound.end * 100) + '%'}"></view></view>
        <view class="row">
          <button data-skills-play class="primary" @click="sound.playing ? media.pause() : media.play()">{{ sound.playing ? t.pause : t.play }}</button>
          <button :class="{chosen:sound.loop}" :aria-pressed="sound.loop" @click="sound.loop = !sound.loop">{{ t.loop }}</button>
          <button @click="media.mark('all')">{{ t.reset }}</button>
          <button @click="media.mark('a')">{{ t.markA }} {{ sound.start.toFixed(1) }}</button>
          <button @click="media.mark('b')">{{ t.markB }} {{ sound.end.toFixed(1) }}</button>
        </view>
        <text class="muted">{{ t.rate }}</text>
        <view class="tabs">
          <button v-for="rate in rates" :key="rate" :aria-pressed="sound.rate === rate" :class="{chosen:sound.rate === rate}" @click="media.setRate(rate)">{{ rate }}×</button>
        </view>
      </template>
      <text v-if="sound.status" role="alert">{{ t[sound.status] }}</text>
      <template v-if="s.mode === 'listen'">
        <textarea v-model="s.dictation" :placeholder="t.dictate" :aria-label="t.dictate" :maxlength="1000" @input="s.checked = false" />
        <view class="row">
          <button class="primary" :disabled="!s.dictation.trim()" @click="s.checked = true">{{ t.compare }}</button>
          <button v-if="account.enabled" :disabled="blocked || !s.dictation.trim()" data-skills-dictation
            @click="s.checked = true; skills.send({action:'DICTATION',exerciseIndex:sound.index,text:s.dictation})">{{ t.account.text }}</button>
          <button @click="choose((sound.index + 1) % lines.length)">{{ t.next }}</button>
        </view>
        <view v-if="s.checked" class="note" role="status">
          <text v-if="comparison.matches">{{ t.match }}</text>
          <text v-if="comparison.missing.length">{{ t.missing }} · {{ comparison.missing.join(', ') }}</text>
          <text v-if="comparison.extra.length">{{ t.extra }} · {{ comparison.extra.join(', ') }}</text>
        </view>
      </template>
      <template v-else>
        <text class="muted">{{ t.privacy }}</text>
        <view class="row">
          <template v-if="sound.recording || sound.asking">
            <text :data-skills-live="sound.recording" role="status">{{ sound.asking ? t.asking : t.live }}</text>
            <button data-skills-stop class="primary" @click="sound.asking ? media.suspend() : media.stop()">{{ t.stop }}</button>
          </template>
          <template v-else>
            <button data-skills-record class="primary" @click="media.record(false)">{{ t.record }}</button>
            <button data-skills-shadow :disabled="!sound.ready" @click="media.record(true)">{{ t.shadow }}</button>
          </template>
          <button data-skills-replay v-if="sound.recorded" @click="sound.replaying ? media.pause() : media.replay()">{{ sound.replaying ? t.pause : t.replay }}</button>
          <button data-skills-erase v-if="sound.recorded" @click="media.erase()">{{ t.erase }}</button>
        </view>
        <template v-if="account.enabled && sound.recorded && !round">
          <text v-if="sound.reflected" role="status" data-speak-saved>{{ t.account.reflected }}</text>
          <text v-else-if="!sound.heard">{{ t.account.hearFirst }}</text>
          <template v-else>
            <text>{{ t.account.selfCheck }}</text>
            <view class="row">
              <button data-speak-again :disabled="blocked || sound.replaying" @click="skills.reflect(sound,'again')">{{ t.account.retrySpeech }}</button>
              <button data-speak-done class="primary" :disabled="blocked || sound.replaying" @click="skills.reflect(sound,'done')">{{ t.account.fluent }}</button>
            </view>
          </template>
        </template>
      </template>
    </view>
    <view v-else-if="s.mode === 'sounds'" class="sheet">
      <text class="heading">{{ t.sounds }} · {{ account.enabled ? t.soundsLab.sample : 'EN_48_PHASE1' }}</text>
      <text v-if="s.loading" role="status">{{ t.loading }}</text>
      <template v-else-if="s.sounds && phoneme && mouth">
        <view class="note">
          <view class="mouth" :aria-label="t.mouth" :style="{height:(28+mouth.jawOpen*32)+'px',width:(100-mouth.lipRound*40)+'px'}">
            <view :style="{bottom:(mouth.tongueHeight*30+10)+'%'}"></view>
          </view>
          <text class="sample">{{ phoneme.symbol }} · {{ phoneme.exampleWord }}</text>
          <text>{{ mouth.voicing ? t.voiced : t.unvoiced }} · {{ t.open }} {{ mouth.jawOpen }} · {{ t.tongue }} {{ mouth.tongueHeight }}</text>
        </view>
        <view class="row"><button v-for="(item,i) in s.sounds.items" :data-skills-sound="i" :key="item.phonemeId" :aria-pressed="s.selected === i" :class="{chosen:s.selected === i}" @click="pronunciation.stop(); s.selected = i">{{ item.symbol }}</button></view>
        <text>{{ t.soundsLab.groups }}</text>
        <text>{{ t.soundsLab.note }}</text>
        <view class="row">
          <button data-skills-example @click="pronunciation.speak(phoneme.exampleWord)">{{ t.soundsLab.example }}</button>
          <button v-if="s.drill.voice === 'speaking'" @click="pronunciation.stop()">{{ t.stop }}</button>
          <text role="status" :data-local-voice="s.drill.voice">{{ t.soundsLab[s.drill.voice] }}</text>
        </view>
        <view v-if="drill" class="sheet note" data-skills-pair>
          <text class="sample">{{ drill.word }} · {{ t.soundsLab.question }}</text>
          <view class="row">
            <button @click="pronunciation.speak(drill.word)">{{ t.soundsLab.listen }}</button>
            <button v-for="option in drill.options" :key="option.phonemeId" data-skills-pair-choice
              :disabled="drill.matched !== null" :aria-pressed="s.drill.choice === option.phonemeId"
              @click="pronunciation.answer(option.phonemeId)">{{ option.symbol }}</button>
          </view>
          <text v-if="drill.matched !== null" role="status" data-skills-pair-result>
            {{ drill.matched ? t.soundsLab.right : t.soundsLab.wrong }} · {{ drill.correct.symbol }} · {{ drill.correct.exampleWord }}
          </text>
          <button @click="pronunciation.next()">{{ t.soundsLab.next }}</button>
        </view>
        <text v-else>{{ t.soundsLab.noPairs }}</text>
        <text v-if="s.sounds.pairs.length" class="heading">{{ t.pairs }}</text>
        <view v-for="pair in s.sounds.pairs" :key="pair.pairId" class="row">
          <button @click="selectSymbol(pair.leftPhonemeId)">{{ pair.leftWord }}</button>
          <text>↔</text>
          <button @click="selectSymbol(pair.rightPhonemeId)">{{ pair.rightWord }}</button>
        </view>
      </template>
      <template v-else><text role="status">{{ t.catalogMissing }}</text><button @click="catalog()">{{ t.retry }}</button></template>
    </view>
    <view v-else-if="s.mode === 'write'" class="sheet">
      <view class="tabs"><button v-for="(name,i) in t.activities" :key="name" :class="{chosen:s.task === i}" :aria-pressed="s.task === i" @click="s.task = i; s.showReference = false">{{ name }}</button></view>
      <text class="sample">{{ t.prompts[s.task] }}</text>
      <textarea :value="study.drafts[s.task]" :aria-label="t.draft" :placeholder="t.draft" :maxlength="1000" @input="write" />
      <view class="row">
        <button data-skills-compare class="primary" :disabled="!study.drafts[s.task].trim()" @click="s.showReference = true">{{ t.compare }}</button>
        <button @click="study.write(s.task, ''); s.showReference = false">{{ t.rewrite }}</button>
      </view>
      <view v-if="s.showReference" class="note">
        <text>{{ matches() ? t.match : t.answer }}</text>
        <text v-for="example in writing[s.task]" :key="example">{{ example }}</text><text class="muted">{{ t.self }}</text>
        <view class="row">
          <button @click="study.reflect(s.task, 'again')">{{ t.again }}</button>
          <button data-skills-reflect @click="study.reflect(s.task, 'done')">{{ t.done }}</button>
        </view>
      </view>
      <text v-if="study.reflections[s.task]" role="status">{{ t.reflected }} · {{ study.reflections[s.task] === 'done' ? t.done : t.again }}</text>
      <button v-if="account.enabled && study.reflections[s.task]" data-skills-writing class="primary"
        :disabled="blocked || !study.drafts[s.task].trim()" @click="submitWriting">{{ t.account.writing }}</button>
    </view>
    <view v-else-if="account.enabled" class="sheet" data-account-paper>
      <text class="heading">{{ round ? t.account[round.paper] : t[s.mode] }}</text>
      <template v-if="round">
        <text class="timer" data-skills-remaining>{{ t.remaining }} · {{ account.seconds }} s</text>
        <view v-if="round.status === 'PAUSED'" class="row">
          <text role="status">{{ t.account.paused }}</text>
          <button class="primary" :disabled="blocked" data-skills-resume @click="skills.forRound('RESUME')">{{ t.account.resume }}</button>
        </view>
        <text v-else-if="account.seconds === 0" role="status">{{ t.account.finished }}</text>
        <template v-else>
          <button :disabled="blocked" data-skills-pause @click="skills.forRound('PAUSE')">{{ t.pause }}</button>
          <view v-for="(q,i) in round.questions" :key="i" class="note sheet" :data-skills-question="i">
            <text>{{ i+1 }}. {{ q.stem }}</text>
            <view class="row">
              <button v-for="(option,j) in q.options" :key="j" :disabled="blocked" :data-skills-option="j"
                :class="{chosen:round.selections[i] === j}" :aria-pressed="round.selections[i] === j" @click="skills.forRound('CHOOSE',i,j)">{{ option }}</button>
            </view>
          </view>
          <button class="primary" :disabled="blocked" data-skills-submit @click="skills.forRound('SUBMIT')">{{ t.account.submit }}</button>
        </template>
      </template>
      <template v-else-if="account.state">
        <text>{{ t.account.clock }}</text>
        <text v-if="s.mode === 'checkpoint' && !account.state.unlocked">{{ t.locked }}</text>
        <view class="row">
          <button v-for="paper in sheets" :key="paper" class="primary" :data-skills-start="paper"
            :disabled="blocked || (paper === 'checkpoint' && !account.state.unlocked)"
            @click="skills.send({action:'START',paper})">{{ t.paper }} · {{ t.account[paper] }}</button>
        </view>
        <view v-if="latest?.review" class="note sheet" data-skills-result>
          <text>{{ t.account[latest.activity] }} · {{ latest.correct }} / {{ latest.total }}</text>
          <text v-if="latest.expired">{{ t.account.expired }}</text>
          <text>{{ latest.weak?.length ? t.focus : t.noWeak }} {{ latest.weak?.map(skill => t[skill]).join(' · ') }}</text>
          <text v-for="q in latest.review.filter(q => !q.correct)" :key="q.stem">{{ q.stem }} · {{ t.answer }} · {{ q.reference }}</text>
        </view>
        <button v-if="account.state.unlocked && s.mode === 'exam'" @click="switchMode('checkpoint')">{{ t.nextStep }}</button>
      </template>
    </view>
    <view v-else class="sheet">
      <text class="heading">{{ study.round ? title(study.round.paper) : t[s.mode] }}</text>
      <template v-if="study.round">
        <text class="timer">{{ t.remaining }} · {{ study.seconds }} s</text>
        <view v-for="(index,i) in study.round.order" :key="index" class="note">
          <text>{{ i + 1 }}. {{ papers[study.round.paper][index].stem }}</text>
          <button v-for="(option, choice) in papers[study.round.paper][index].options" :key="option"
            :class="{chosen:study.round.answers[i] === choice}" :aria-pressed="study.round.answers[i] === choice" @click="study.choose(i, choice)">{{ option }}</button>
        </view>
        <button class="primary" @click="study.submit()">{{ t.submit }}</button>
      </template>
      <template v-else>
        <text v-if="s.mode === 'checkpoint' && !study.unlocked">{{ t.locked }}</text>
        <text class="muted">{{ t.clock }}</text>
        <button v-for="sheet in sheets" :key="sheet" class="primary" :disabled="sheet === 'checkpoint' && !study.unlocked" @click="study.start(sheet)">{{ t.paper }} · {{ title(sheet) }}</button>
        <view v-if="study.latest" class="note" role="status">
          <text class="heading">{{ t.result }} · {{ title(study.latest.paper) }} · {{ study.latest.correct }}/4</text>
          <text>{{ study.latest.weak.length ? t.focus : t.noWeak }} {{ study.latest.weak.map(skill => t[skill]).join(' · ') }}</text>
          <template v-for="(index,i) in study.latest.order" :key="index">
            <text v-if="papers[study.latest.paper][index].options[study.latest.answers[i]] !== papers[study.latest.paper][index].reference">
              {{ papers[study.latest.paper][index].stem }} · {{ t.answer }} · {{ papers[study.latest.paper][index].reference }}
            </text>
          </template>
          <button v-if="study.unlocked && s.mode === 'exam'" @click="switchMode('checkpoint')">{{ t.nextStep }}</button>
        </view>
        <text v-if="study.history.length" class="heading">{{ t.history }}</text>
        <text v-for="result in study.history" :key="result.id">{{ title(result.paper) }} · {{ mobileI18n.formatDate(result.submitted, { dateStyle: 'short', timeStyle: 'short' }) }} · {{ result.correct }}/4</text>
      </template>
    </view>
    <LocalSkillProgress v-if="account.enabled && account.state && !round" :revision="account.state.revision"
      :target="repair" :mistakes-only="!!repair" @saved="skills.refresh()" />
    <view v-if="account.enabled && account.state" class="sheet" data-skills-history>
      <text class="heading">{{ t.account.history }}</text>
      <text v-if="!account.state.history.length && !account.state.speaking?.length">{{ t.account.empty }}</text>
      <view v-for="note in account.state.speaking" :key="note.attemptId" data-speak-entry class="row">
        <text>{{ mobileI18n.formatDate(note.completedAt, { dateStyle:'short', timeStyle:'short' }) }}
          · {{ t.account[note.activity] }} {{ note.exerciseIndex + 1 }}
          · {{ note.reflection === 'done' ? t.account.fluent : t.account.retrySpeech }}</text>
      </view>
      <view v-for="row in account.state.history" :key="row.attemptId" data-skill-result>
        <view class="row">
          <text class="muted">{{ mobileI18n.formatDate(row.completedAt, { dateStyle:'short', timeStyle:'short' }) }}</text>
          <text>{{ t.account[row.activity] }} {{ row.exerciseIndex === undefined ? '' : row.exerciseIndex + 1 }}</text>
          <text>{{ row.matched === undefined ? row.correct + ' / 4' : row.matched ? t.match : t.account.mismatch }}</text>
          <text v-if="row.reflection">{{ t[row.reflection] }}</text>
          <button v-if="row.review" data-skills-details :aria-expanded="expanded === row.attemptId"
            @click="expanded = expanded === row.attemptId ? '' : row.attemptId">{{ t.account.details }}</button>
        </view>
        <view v-if="expanded === row.attemptId && row.review" class="note" data-skills-detail>
          <text v-for="item in row.review" :key="item.stem">
            {{ item.correct ? '✓' : '×' }} · {{ t[item.skill] }} · {{ item.stem }} · {{ t.answer }} · {{ item.reference }}
          </text>
        </view>
      </view>
    </view>
    <button v-if="!study.round" class="clear" @click="reset()">{{ account.enabled ? t.account.localOnly : t.clear }}</button>
  </view>
</template>

<style scoped lang="scss">
.lab,.sheet,.note { display:grid; grid-template-columns:minmax(0,1fr); gap:14px; }
.lab { color:var(--yx-text-primary); margin:18px auto; max-width:680px; line-height:1.55; overflow-wrap:anywhere; }
/* Reduced motion can leave the scroll-driven page chrome transparent over a long paper. */
.lab :deep(.ios-nav.ios-nav)::before { animation:none; opacity:1; background:var(--ios-bg); }
.sheet { padding:16px; background:var(--v2-card); box-shadow:var(--v2-shadow); border:1px solid var(--v2-line); border-radius:20px; }
.note,.timer { gap:10px; padding:12px; background:var(--ios-accent-soft,var(--v2-soft)); border-radius:16px; }
.heading { font-size:18px; font-weight:700; }
.clock { gap:8px; font-variant-numeric:tabular-nums; }
.sample { font-size:20px; font-weight:600; }
.muted { color:var(--yx-text-secondary); font-size:14px; }
.tabs { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; }
.row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.lab button { min-width:44px; min-height:44px; padding:8px 10px; margin:0; display:flex; align-items:center; justify-content:center; border:1px solid var(--v2-line); border-radius:15px; font-size:14px; font-weight:600; color:inherit; background:var(--v2-card); line-height:1.35; }
.lab button::after { border:none; }
.lab button[data-skills-option], .lab [data-account-skills] button { max-inline-size:100%; white-space:normal; overflow-wrap:anywhere; }
.lab [data-skills-question] { box-shadow:none; }
.lab button.chosen { outline:2px solid currentColor; outline-offset:-3px; color:var(--yx-brand); background:var(--ios-accent-soft,var(--v2-soft)); font-weight:700; }
.lab .primary { background:var(--ios-accent-fill); color:var(--ios-on-accent); }
.lab button[disabled] { opacity:.55; }
.lab textarea { border:1px solid var(--v2-line); border-radius:15px; box-sizing:border-box; width:100%; height:125px; padding:12px; font-size:16px; }
.timeline { height:6px; background:var(--v2-line); border-radius:6px; }
.timeline>view { height:100%; border-radius:6px; background:var(--ios-accent-fill); }
.mouth { display:flex; position:relative; align-items:center; justify-content:center; border:3px solid currentColor; border-radius:50%; }
.mouth>view { position:absolute; width:30px; height:10px; background:currentColor; border-radius:50%; }
</style>
