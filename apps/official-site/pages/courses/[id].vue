<script setup lang="ts">
import { directions } from "~/utils/directions";
import { useOfficialSeo } from "~/utils/seo";

definePageMeta({
  key: (route) => route.path,
  validate: (route) => directions.some((item) => item.id === route.params.id),
});
const copy = useSiteCopy();
const route = useRoute();
const { authLink } = useOfficialSiteLinks();
const direction = directions.find((item) => item.id === route.params.id);
if (!direction) throw createError({ statusCode: 404, statusMessage: "Learning direction not found" });
const kind = direction.key;
const title = computed(() => copy.value.courses.cards[kind].title);
const lead = computed(() => copy.value.detail[kind].lead);
const points = computed(() => kind === "words" || kind === "grammar" || kind === "reading" ? copy.value.detail[kind].points : null);
const sampleAction = computed(() => kind === "listening" || kind === "speaking" || kind === "writing" ? copy.value.detail[kind].action : "");
const sampleTarget = kind === "listening" ? "/courses/daily-words" : "/courses/reading";

const grammarOptions = ["go", "goes", "going"] as const;
const answer = kind === "words" ? 0 : 1;
const choice = ref<number | null>(null);
const options = ref<{ focusFirst: () => void }>();
const solved = computed(() => choice.value === answer);
const grammarSentence = computed(() => `She ${solved.value ? grammarOptions[1] : "___"} to school every day.`);
const feedback = computed(() => {
  if (choice.value === null || (kind !== "words" && kind !== "grammar")) return null;
  return { title: solved.value ? copy.value.detail.right : copy.value.detail.wrong, note: copy.value.detail[kind][solved.value ? "right" : "wrong"] };
});
async function again() {
  choice.value = null;
  await nextTick();
  options.value?.focusFirst();
}
useOfficialSeo({
  title: `${title.value} · ${copy.value.brand}`,
  description: lead.value,
  path: `/courses/${direction.id}`,
  breadcrumbs: [{ name: copy.value.nav.courses, path: "/courses" }, { name: title.value, path: `/courses/${direction.id}` }],
});
</script>
<template>
  <div>
    <section class="wrap intro">
      <div class="copy">
        <NuxtLink to="/courses" class="back"><SiteIcon name="arrow-left" />{{ copy.detail.back }}</NuxtLink>
        <h1>{{ title }}</h1>
        <p>{{ lead }}</p>
        <NuxtLink v-if="direction.ready" :to="authLink('/courses')" external class="btn">{{ copy.detail.practise }}<SiteIcon name="arrow-right" /></NuxtLink>
        <NuxtLink v-else :to="sampleTarget" class="btn btn-soft">{{ sampleAction }}<SiteIcon name="arrow-right" /></NuxtLink>
      </div>

      <div class="sample" :data-tone="direction.tone">
        <template v-if="kind === 'words' || kind === 'grammar'">
          <div v-if="kind === 'words'">
            <p class="word" lang="en">lunch</p>
            <p class="context" lang="en">Mina takes a walk after lunch.</p>
          </div>
          <div v-else>
            <p class="sentence" lang="en">{{ grammarSentence }}</p>
            <p class="muted">{{ copy.detail.grammar.translation }}</p>
          </div>
          <p v-if="kind === 'words'">{{ copy.detail.words.question }}</p>
          <AnswerOptions ref="options" v-model="choice" :options="kind === 'words' ? copy.detail.words.options : grammarOptions" :answer="answer" :label="copy.detail.options" :option-lang="kind === 'grammar' ? 'en' : undefined" />
          <div class="note" role="status" :data-state="choice === null ? undefined : solved ? 'right' : 'wrong'">
            <template v-if="feedback"><strong>{{ feedback.title }}</strong><p>{{ feedback.note }}</p></template>
            <p v-else class="muted">{{ kind === "grammar" ? copy.detail.grammar.prompt : copy.detail.options }}</p>
          </div>
          <button v-if="solved" type="button" class="link" @click="again">{{ copy.detail.again }}<SiteIcon name="retry" /></button>
        </template>

        <template v-else-if="kind === 'reading'">
          <p class="topic large" lang="en">A Small Walk</p>
          <p class="passage" lang="en">Mina takes a short walk after lunch. The quiet walk helps her get ready to work again.</p>
          <div class="note"><strong class="toned">{{ copy.detail.reading.noteTitle }}</strong><p>{{ copy.detail.reading.note }}</p></div>
        </template>

        <template v-else-if="kind === 'listening'">
          <div class="head"><p class="topic">{{ copy.detail.listening.topic }}</p><p class="small">{{ copy.detail.textOnly }}</p></div>
          <div v-for="(line, index) in ['What time is lunch?', 'At noon.']" :key="line" class="line">
            <strong aria-hidden="true">{{ index ? "B" : "A" }}</strong>
            <div><p lang="en">{{ line }}</p><p class="muted">{{ copy.detail.listening.lines[index] }}</p></div>
          </div>
          <div class="note"><p>{{ copy.detail.listening.note }}</p></div>
        </template>

        <template v-else-if="kind === 'speaking'">
          <div class="head"><p class="topic">{{ copy.detail.speaking.topic }}</p><p class="small">{{ copy.detail.textOnly }}</p></div>
          <p class="passage" lang="en">What would you like?</p>
          <p class="model" lang="en">Could I get / an iced latte, / please?</p>
          <div class="note"><p>{{ copy.detail.speaking.note }}</p></div>
        </template>

        <template v-else>
          <p class="topic">{{ copy.detail.writing.topic }}</p>
          <p class="model" lang="en">On Saturdays, I read at a café.</p>
          <p class="muted">{{ copy.detail.writing.translation }}</p>
          <div class="note"><p>{{ copy.detail.writing.note }}</p></div>
        </template>
      </div>
    </section>

    <section v-if="points" class="wrap points"><PointList :points="points" /></section>
    <GuideBar v-else :title="copy.detail.readyTitle" :note="copy.detail.readyNote">
      <NuxtLink to="/courses" class="btn">{{ copy.detail.readyAction }}<SiteIcon name="arrow-right" /></NuxtLink>
    </GuideBar>
  </div>
</template>
<style scoped>
.intro { display: flex; align-items: center; justify-content: space-between; gap: 64px; padding: 40px 0; }
.copy { flex: 0 1 480px; }
.back { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; color: var(--site-brand); line-height: 24px; font-weight: 700; }
.back:hover { text-decoration: underline; text-underline-offset: 4px; }
h1 { margin: 14px 0; color: var(--site-ink); font-size: 40px; line-height: 54px; }
.copy > p { margin-bottom: 14px; color: var(--site-muted); }
.sample { --tone: var(--site-green); --soft: var(--site-green-soft); display: grid; flex: 0 1 736px; gap: 18px; min-width: 0; padding: 32px; border-radius: 20px; background: var(--soft); }
.sample[data-tone="violet"] { --tone: var(--site-brand); --soft: var(--site-tint); }
.sample[data-tone="blue"] { --tone: var(--site-blue); --soft: var(--site-blue-soft); }
.sample[data-tone="amber"] { --tone: var(--site-amber); --soft: var(--site-amber-soft); }
.sample[data-tone="rose"] { --tone: var(--site-rose); --soft: var(--site-rose-soft); }
.sample[data-tone="plum"] { --tone: var(--site-violet); --soft: var(--site-violet-soft); }
:root[data-theme="high-contrast"] .sample { box-shadow: inset 0 0 0 1px var(--site-line); }
.muted { color: var(--site-muted); }
.word { color: var(--tone); font-size: 40px; line-height: 54px; font-weight: 700; }
.context { margin-top: 4px; color: var(--site-ink); font-size: 20px; line-height: 30px; font-weight: 700; }
.sentence { margin-bottom: 4px; color: var(--site-ink); font-size: 32px; line-height: 44px; font-weight: 700; }
.passage { color: var(--site-ink); font-size: 20px; line-height: 30px; font-weight: 500; }
.model { color: var(--site-ink); font-size: 30px; line-height: 42px; font-weight: 700; }
.topic { color: var(--tone); font-weight: 700; }
.topic.large { font-size: 32px; line-height: 44px; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.line { display: flex; gap: 14px; }
.line strong { color: var(--tone); font-size: 24px; line-height: 34px; }
.line p[lang] { color: var(--site-ink); font-size: 24px; line-height: 34px; font-weight: 700; }
.note { padding: 16px; border-radius: 14px; background: var(--site-card); }
.note strong { display: block; margin-bottom: 2px; color: var(--site-green); }
.note strong.toned { color: var(--tone); }
.note[data-state="wrong"] strong { color: var(--site-amber); }
.sample > .link { justify-self: start; color: var(--tone); }
.points { padding: 8px 0 48px; }
@media (max-width: 1100px) and (min-width: 768px) { .intro { gap: 32px; } .sentence, .model { font-size: 24px; line-height: 34px; } .sample { flex-basis: 56%; padding: 24px; } .copy { flex-basis: 40%; } }
@media (max-width: 767px) {
  .intro { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; padding: 20px 0 32px; }
  h1 { margin: 10px 0; font-size: 28px; line-height: 38px; }
  .copy > p { margin-bottom: 10px; }
  .sample { gap: 14px; padding: 20px; }
  .word { font-size: 28px; line-height: 38px; }
  .context, .passage { font-size: 18px; line-height: 28px; }
  .sentence, .model, .topic.large { font-size: 24px; line-height: 34px; }
  .line strong, .line p[lang] { font-size: 20px; }
  .points { padding: 0 0 32px; }
}
</style>
