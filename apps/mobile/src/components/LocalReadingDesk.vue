<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { readingCopy } from '@englishflow/i18n/local-reading'
import { readerState, levels, readingDesk, wordPieces, evidenceIndex } from '../../../../packages/domain/src/local-reading'
import { practiceExplanation } from '../../../../packages/api-client/src/verified-practice'
import { useSessionStore } from '../stores/session'
import { mobileApiClient } from '../api/client'
import { b10UiLocale } from '../platform/b10-foundation'
const locale = b10UiLocale

const account = useSessionStore()
const owner = account.verifiedSubject
const t = computed(() => readingCopy(locale.value))
const s = reactive(readerState())
const active = computed(() => s.article?.blocks[s.index])
const pieces = computed(() => wordPieces(active.value?.text ?? ''))
let mounted = true
const desk = readingDesk(s, {
  allowed: () => mounted && !document.hidden && !!owner && owner === account.verifiedSubject
    && account.isLearningReady && !account.learningConsentWithdrawn && !account.deletionPending,
  call: (path, method = 'GET', body, key) => mobileApiClient.request(path, { method, data:body, header:key ? { 'Idempotency-Key':key } : {} })
})
function visible() {
  if (document.hidden) desk.suspend()
  else void desk.catalog()
}
onMounted(() => { document.addEventListener('visibilitychange', visible); visible() })
onBeforeUnmount(() => { mounted = false; document.removeEventListener('visibilitychange',visible); desk.suspend() })
async function move(index:number) {
  await desk.move(index)
  const target = document.querySelector<HTMLElement>('[data-reader-active]')
  target?.focus({ preventScroll:true })
  target?.scrollIntoView({ block:'nearest' })
}
</script>

<template>
  <view class="reader" data-graded-reader="mobile" :aria-busy="s.busy">
    <view class="line spread">
      <text class="tag">{{ t.scope }}</text>
      <button v-if="s.article" :disabled="s.busy" data-reader-list @click="desk.catalog()">{{ t.back }}</button>
      <text v-if="s.busy" role="status">{{ t.loading }}</text>
    </view>
    <view v-if="s.error" class="panel line" role="alert">
      <text>{{ t.errors[s.error] }}</text><button :disabled="s.busy" @click="desk.catalog()">{{ t.retry }}</button>
    </view>
    <view v-if="s.article && active" class="workspace">
      <view class="panel passage">
        <view class="line spread"><text class="tag">{{ s.article.cefrLevel }} · {{ s.article.wordCount }} {{ t.words }}</text>
          <view class="line">
            <button :disabled="s.size <= -1" :aria-label="t.smaller" @click="s.size--">A−</button>
            <button :disabled="s.size >= 2" :aria-label="t.larger" @click="s.size++">A+</button>
          </view>
        </view>
        <view role="heading" aria-level="2" class="subhead">{{ s.article.title.replace('【本地合成试学】','') }}</view>
        <view class="line" role="group" :aria-label="t.paragraph">
          <text>{{ t.paragraph }}</text>
          <button v-for="(block,index) in s.article.blocks" :key="block.blockId" :disabled="s.busy"
            :data-reader-block="block.blockId" :aria-pressed="s.index===index" @click="move(index)">{{ index+1 }}</button>
          <text v-if="s.progress" class="muted" :data-reader-position="s.progress.blockId">{{ t.synced }} · {{ t.paragraph }} {{ s.index+1 }}/{{ s.article.blocks.length }}</text>
        </view>
        <view class="muted">{{ t.hint }}</view>
        <view data-reader-active tabindex="-1" class="prose" lang="en" :style="{fontSize:(1.1+s.size*0.125)+'em'}">
          <template v-for="(piece,i) in pieces" :key="i">
            <button v-if="piece.word" class="token" :data-word="piece.value" :class="{picked:s.word?.tokenId===piece.value || s.missing===piece.value}"
              :disabled="s.busy" @click="desk.lookup(piece.value)">{{ piece.value }}</button><text v-else>{{ piece.value }}</text>
          </template>
        </view>
        <view v-if="s.word" class="gloss" data-reader-gloss>
          <view class="line spread">
            <text class="emphasis">{{ s.word.lemma }} · {{ s.word.partOfSpeech }}</text>
            <button :disabled="s.busy" :aria-label="t.close" @click="s.word=undefined">×</button>
          </view>
          <view>{{ s.word.meaningCn }}</view>
          <view>{{ s.word.exampleText }}</view>
          <view class="muted">{{ s.word.exampleTranslation }}</view>
          <view class="line">
            <text v-if="s.word.entry" data-reader-bookmarked>{{ t.saved }}</text>
            <button :disabled="s.busy" data-reader-bookmark @click="desk.toggle()">{{ s.word.entry ? t.remove : t.add }}</button>
          </view>
        </view>
        <view v-else-if="s.missing" class="muted" data-reader-unlisted>{{ s.missing }} · {{ t.off }}</view>
        <view class="line">
          <button data-reader-translation :aria-pressed="s.translation" @click="s.translation=!s.translation">{{ s.translation ? t.hide : t.translation }}</button>
          <button v-if="active.sentenceNotes?.length" :aria-pressed="s.notes" @click="s.notes=!s.notes">{{ s.notes ? t.collapse : t.expand }}</button>
        </view>
        <view v-if="s.translation" data-reader-cn lang="zh-CN" class="translation">{{ active.translation }}</view>
        <view v-if="s.notes && active.sentenceNotes?.length" class="gloss" data-reader-notes>
          <text class="emphasis">{{ t.note }}</text>
          <view v-for="note in active.sentenceNotes" :key="note.quote"><view>{{ note.quote }}</view><view class="muted">{{ note.explanation }}</view></view>
        </view>
        <view class="line spread">
          <button :disabled="s.busy || !s.index" @click="move(s.index-1)">{{ t.previous }}</button>
          <button :disabled="s.busy || s.index===s.article.blocks.length-1" @click="move(s.index+1)">{{ t.next }}</button>
        </view>
      </view>
      <view class="panel">
        <view role="heading" aria-level="2" class="subhead">{{ t.check }}</view>
        <view v-for="q in s.questions" :key="q.questionId" class="question" data-reader-question>
          <text class="emphasis">{{ q.stemText }}</text>
          <button v-for="o in q.options" :key="o.optionCode" class="choice" :aria-pressed="q.chosen===o.optionCode"
            :disabled="s.busy || !!q.submission" :data-reader-option="o.optionCode" @click="q.chosen=o.optionCode">{{ o.label }}</button>
          <button v-if="!q.report" class="submit" :disabled="s.busy || !q.chosen" data-reader-answer
            @click="q.chosen && desk.answer(q,q.chosen)">{{ t.submit }}</button>
          <template v-else>
            <view v-if="q.review" data-reader-feedback role="status" class="gloss">
              <text class="emphasis">{{ q.review.correct ? t.correct : t.wrong }}</text>
              <view>{{ t.solution }} · {{ q.review.answer }}</view>
              <view class="muted">{{ practiceExplanation(q.review,locale) }}</view>
            </view>
            <view v-else><view>{{ t.pending }}</view><button :disabled="s.busy" @click="desk.reloadReview(q)">{{ t.retryReview }}</button></view>
            <button v-if="evidenceIndex(s.article,q)>=0" data-reader-evidence :disabled="s.busy" @click="move(evidenceIndex(s.article,q))">{{ t.evidence }}</button>
            <view v-else>{{ t.noEvidence }}</view>
          </template>
        </view>
      </view>
    </view>
    <view v-else-if="!s.error" class="workspace">
      <view class="panel index">
        <view role="heading" aria-level="2" class="subhead">{{ t.catalog }}</view>
        <view class="line tabs" role="group" :aria-label="t.pick">
          <button v-for="l in levels" :key="l" :data-reader-level="l" :aria-pressed="s.level===l" :disabled="s.busy" @click="desk.catalog(l)">{{ l }}</button>
        </view>
        <view v-if="!s.busy && !s.cards.length">{{ t.empty }}</view>
        <button v-for="card in s.cards" :key="card.articleId" class="row" :disabled="s.busy" :data-reader-open="card.articleId"
          @click="desk.open(card)"><text>{{ card.title.replace('【本地合成试学】','') }}</text><text aria-hidden="true">→</text></button>
        <button v-if="s.more" class="more" :disabled="s.busy" data-reader-more @click="desk.moreCards()">{{ t.more }}</button>
      </view>
      <view class="panel recent">
        <view role="heading" aria-level="2" class="subhead">{{ t.history }}</view>
        <view v-if="!s.busy && !s.recent.length" class="muted">{{ t.noRecent }}</view>
        <button v-for="card in s.recent" :key="card.articleId" class="row" :disabled="s.busy" :data-reader-recent="card.articleId" @click="desk.open(card)">
          <text>{{ card.title.replace('【本地合成试学】','') }}</text><text class="tag">{{ card.cefrLevel }} · {{ t.paragraph }} {{ card.blockId.slice(6) }}</text>
        </button>
        <button v-if="s.earlier" class="more" :disabled="s.busy" data-reader-older @click="desk.earlier()">{{ t.older }}</button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.reader,.panel,.question,.gloss{display:grid;align-content:start;gap:var(--v2-space-3);min-width:0;color:var(--v2-ink);line-height:1.65}
.reader{font-size:var(--v2-text-md);padding-block:var(--v2-space-3) var(--v2-space-12)}
.workspace{display:grid;align-items:start;grid-template-columns:minmax(0,1fr);gap:var(--v2-space-4)}
.panel{padding:var(--v2-space-4);background:var(--v2-card);border:1px solid var(--v2-line);border-radius:var(--v2-radius-lg);box-shadow:var(--v2-shadow);overflow-wrap:anywhere}
.line{display:flex;align-items:center;gap:var(--v2-space-2);flex-wrap:wrap}
.spread{justify-content:space-between}
.reader view,.reader .subhead,.reader button{margin:0}
.emphasis{font-weight:700}.reader .subhead{font-size:var(--v2-text-lg);font-weight:700}
.reader button{display:inline-flex;justify-content:center;align-items:center;min-height:var(--v2-space-12);padding:var(--v2-space-2) var(--v2-space-3);border-radius:var(--v2-radius-md);border:1px solid var(--v2-line);background:var(--v2-card);color:var(--v2-ink);font:inherit;line-height:1.45;white-space:normal;cursor:pointer}
.reader button::after{border:0}
.reader button:focus-visible,.reader button:hover:not(:disabled),.reader .picked,.reader [aria-pressed="true"]{outline:2px solid currentColor;outline-offset:-2px;background:var(--v2-soft);color:var(--v2-brand)}
.reader button[aria-pressed="true"]{font-weight:700}
.reader button:disabled{opacity:.68;cursor:default}
.reader .row{display:flex;text-align:left;justify-content:space-between;gap:var(--v2-space-3);padding-block:var(--v2-space-3);border-width:0 0 1px;border-radius:0}
.recent .row{align-items:flex-start;flex-direction:column;gap:var(--v2-space-1)}
.reader .choice{text-align:left;justify-content:flex-start}
.reader .submit{font-weight:700;color:var(--v2-brand);background:var(--v2-soft)}
.prose{line-height:2.1;white-space:pre-wrap;word-break:normal}
.reader .token{font:inherit;line-height:inherit;display:inline;min-height:0;background:transparent;color:inherit;border:0;padding:0;vertical-align:baseline;white-space:normal}
.reader .token:disabled{opacity:1}
.reader .token.picked{text-decoration:underline}
.tag,.muted{font-size:var(--v2-text-sm);color:var(--v2-mut)}
.tag{font-weight:650;color:var(--v2-brand)}
.gloss,.translation{padding:var(--v2-space-3);border-radius:var(--v2-radius-md);background:var(--v2-soft)}
.tabs button{flex:1;padding-inline:var(--v2-space-1)}
.question+.question{border-top:1px solid var(--v2-line);padding-top:var(--v2-space-3)}
.reader {max-width:36rem;margin-inline:auto}.recent{order:-1}.reader .tabs{display:grid;grid-template-columns:repeat(6,minmax(0,1fr))}
</style>
