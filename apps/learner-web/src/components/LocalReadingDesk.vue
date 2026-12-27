<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { readingCopy } from '@englishflow/i18n/local-reading'
import { readerState, levels, readingDesk, wordPieces, evidenceIndex } from '../../../../packages/domain/src/local-reading'
import { practiceExplanation } from '../../../../packages/api-client/src/verified-practice'
import { useSessionStore } from '../stores/session'
import { apiClient } from '../api/client'
import { useLearningUi } from '../platform/learning-ui'
const { locale } = useLearningUi()

const account = useSessionStore()
const owner = account.userId
const t = computed(() => readingCopy(locale.value))
const s = reactive(readerState())
const active = computed(() => s.article?.blocks[s.index])
const pieces = computed(() => wordPieces(active.value?.text ?? ''))
let mounted = true
const desk = readingDesk(s, {
  allowed: () => mounted && !document.hidden && !!owner && owner === account.userId
    && account.isLearningReady && !account.learningConsentWithdrawn && !account.deletionPending,
  call: (path, method = 'GET', body, key) => apiClient.request(path, { method, body, headers:key ? { 'Idempotency-Key':key } : {} })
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
  <section class="reader" data-graded-reader="web" :aria-busy="s.busy">
    <div class="line spread">
      <span class="tag">{{ t.scope }}</span>
      <button v-if="s.article" :disabled="s.busy" data-reader-list @click="desk.catalog()">{{ t.back }}</button>
      <span v-if="s.busy" role="status">{{ t.loading }}</span>
    </div>
    <div v-if="s.error" class="panel line" role="alert">
      <span>{{ t.errors[s.error] }}</span><button :disabled="s.busy" @click="desk.catalog()">{{ t.retry }}</button>
    </div>
    <div v-if="s.article && active" class="workspace">
      <article class="panel passage">
        <div class="line spread"><span class="tag">{{ s.article.cefrLevel }} · {{ s.article.wordCount }} {{ t.words }}</span>
          <div class="line">
            <button :disabled="s.size <= -1" :aria-label="t.smaller" @click="s.size--">A−</button>
            <button :disabled="s.size >= 2" :aria-label="t.larger" @click="s.size++">A+</button>
          </div>
        </div>
        <h2>{{ s.article.title.replace('【本地合成试学】','') }}</h2>
        <div class="line" role="group" :aria-label="t.paragraph">
          <span>{{ t.paragraph }}</span>
          <button v-for="(block,index) in s.article.blocks" :key="block.blockId" :disabled="s.busy"
            :data-reader-block="block.blockId" :aria-pressed="s.index===index" @click="move(index)">{{ index+1 }}</button>
          <span v-if="s.progress" class="muted" :data-reader-position="s.progress.blockId">{{ t.synced }} · {{ t.paragraph }} {{ s.index+1 }}/{{ s.article.blocks.length }}</span>
        </div>
        <p class="muted">{{ t.hint }}</p>
        <div data-reader-active tabindex="-1" class="prose" lang="en" :style="{fontSize:(1.1+s.size*0.125)+'em'}">
          <template v-for="(piece,i) in pieces" :key="i">
            <button v-if="piece.word" class="token" :data-word="piece.value" :class="{picked:s.word?.tokenId===piece.value || s.missing===piece.value}"
              :disabled="s.busy" @click="desk.lookup(piece.value)">{{ piece.value }}</button><span v-else>{{ piece.value }}</span>
          </template>
        </div>
        <div v-if="s.word" class="gloss" data-reader-gloss>
          <div class="line spread">
            <strong>{{ s.word.lemma }} · {{ s.word.partOfSpeech }}</strong>
            <button :disabled="s.busy" :aria-label="t.close" @click="s.word=undefined">×</button>
          </div>
          <p>{{ s.word.meaningCn }}</p>
          <p>{{ s.word.exampleText }}</p>
          <p class="muted">{{ s.word.exampleTranslation }}</p>
          <div class="line">
            <span v-if="s.word.entry" data-reader-bookmarked>{{ t.saved }}</span>
            <button :disabled="s.busy" data-reader-bookmark @click="desk.toggle()">{{ s.word.entry ? t.remove : t.add }}</button>
          </div>
        </div>
        <p v-else-if="s.missing" class="muted" data-reader-unlisted>{{ s.missing }} · {{ t.off }}</p>
        <div class="line">
          <button data-reader-translation :aria-pressed="s.translation" @click="s.translation=!s.translation">{{ s.translation ? t.hide : t.translation }}</button>
          <button v-if="active.sentenceNotes?.length" :aria-pressed="s.notes" @click="s.notes=!s.notes">{{ s.notes ? t.collapse : t.expand }}</button>
        </div>
        <p v-if="s.translation" data-reader-cn lang="zh-CN" class="translation">{{ active.translation }}</p>
        <div v-if="s.notes && active.sentenceNotes?.length" class="gloss" data-reader-notes>
          <strong>{{ t.note }}</strong>
          <div v-for="note in active.sentenceNotes" :key="note.quote"><p>{{ note.quote }}</p><p class="muted">{{ note.explanation }}</p></div>
        </div>
        <div class="line spread">
          <button :disabled="s.busy || !s.index" @click="move(s.index-1)">{{ t.previous }}</button>
          <button :disabled="s.busy || s.index===s.article.blocks.length-1" @click="move(s.index+1)">{{ t.next }}</button>
        </div>
      </article>
      <aside class="panel">
        <h2>{{ t.check }}</h2>
        <div v-for="q in s.questions" :key="q.questionId" class="question" data-reader-question>
          <strong>{{ q.stemText }}</strong>
          <button v-for="o in q.options" :key="o.optionCode" class="choice" :aria-pressed="q.chosen===o.optionCode"
            :disabled="s.busy || !!q.submission" :data-reader-option="o.optionCode" @click="q.chosen=o.optionCode">{{ o.label }}</button>
          <button v-if="!q.report" class="submit" :disabled="s.busy || !q.chosen" data-reader-answer
            @click="q.chosen && desk.answer(q,q.chosen)">{{ t.submit }}</button>
          <template v-else>
            <div v-if="q.review" data-reader-feedback role="status" class="gloss">
              <strong>{{ q.review.correct ? t.correct : t.wrong }}</strong>
              <p>{{ t.solution }} · {{ q.review.answer }}</p>
              <p class="muted">{{ practiceExplanation(q.review,locale) }}</p>
            </div>
            <div v-else><p>{{ t.pending }}</p><button :disabled="s.busy" @click="desk.reloadReview(q)">{{ t.retryReview }}</button></div>
            <button v-if="evidenceIndex(s.article,q)>=0" data-reader-evidence :disabled="s.busy" @click="move(evidenceIndex(s.article,q))">{{ t.evidence }}</button>
            <p v-else>{{ t.noEvidence }}</p>
          </template>
        </div>
      </aside>
    </div>
    <div v-else-if="!s.error" class="workspace">
      <section class="panel index">
        <h2>{{ t.catalog }}</h2>
        <div class="line tabs" role="group" :aria-label="t.pick">
          <button v-for="l in levels" :key="l" :data-reader-level="l" :aria-pressed="s.level===l" :disabled="s.busy" @click="desk.catalog(l)">{{ l }}</button>
        </div>
        <p v-if="!s.busy && !s.cards.length">{{ t.empty }}</p>
        <button v-for="card in s.cards" :key="card.articleId" class="row" :disabled="s.busy" :data-reader-open="card.articleId"
          @click="desk.open(card)"><span>{{ card.title.replace('【本地合成试学】','') }}</span><span aria-hidden="true">→</span></button>
        <button v-if="s.more" class="more" :disabled="s.busy" data-reader-more @click="desk.moreCards()">{{ t.more }}</button>
      </section>
      <aside class="panel recent">
        <h2>{{ t.history }}</h2>
        <p v-if="!s.busy && !s.recent.length" class="muted">{{ t.noRecent }}</p>
        <button v-for="card in s.recent" :key="card.articleId" class="row" :disabled="s.busy" :data-reader-recent="card.articleId" @click="desk.open(card)">
          <span>{{ card.title.replace('【本地合成试学】','') }}</span><span class="tag">{{ card.cefrLevel }} · {{ t.paragraph }} {{ card.blockId.slice(6) }}</span>
        </button>
        <button v-if="s.earlier" class="more" :disabled="s.busy" data-reader-older @click="desk.earlier()">{{ t.older }}</button>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.reader,.panel,.question,.gloss{display:grid;align-content:start;gap:var(--v2-space-3);min-width:0;color:var(--v2-ink);line-height:1.65}
.reader{font-size:var(--v2-text-md);padding-block:var(--v2-space-3) var(--v2-space-12)}
.workspace{display:grid;align-items:start;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:var(--v2-space-4)}
.panel{padding:var(--v2-space-4);background:var(--v2-card);border:1px solid var(--v2-line);border-radius:var(--v2-radius-lg);box-shadow:var(--v2-shadow);overflow-wrap:anywhere}
.line{display:flex;align-items:center;gap:var(--v2-space-2);flex-wrap:wrap}
.spread{justify-content:space-between}
.reader p,.reader h2,.reader button{margin:0}
.reader h2{font-size:var(--v2-text-lg);font-weight:700}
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
@media(max-width:850px){.workspace{grid-template-columns:minmax(0,1fr)}.recent{order:-1}}
</style>
