<script setup lang="ts">
const copy = useSiteCopy();
const samples = [
  { stem: "I enjoy ___ on weekends.", options: ["read", "reading", "to read"] },
  { stem: "They enjoy ___ together.", options: ["sing", "singing", "to sing"] },
] as const;
const answer = 1;
const index = ref(0);
const choice = ref<number | null>(null);
const options = ref<{ focusFirst: () => void }>();
const sample = computed(() => samples[index.value]!);
const solved = computed(() => choice.value === answer);
const sentence = computed(() => solved.value ? sample.value.stem.replace("___", sample.value.options[answer]) : sample.value.stem);
const feedback = computed(() => {
  if (choice.value === null) return index.value ? copy.value.trial.promptSecond : copy.value.trial.prompt;
  return solved.value ? copy.value.trial.right : copy.value.trial.wrong;
});
async function another() {
  index.value = 1 - index.value;
  choice.value = null;
  await nextTick();
  options.value?.focusFirst();
}
</script>
<template>
  <section id="quick-trial" class="card" :aria-label="copy.trial.label">
    <span id="practice-example" />
    <div class="question">
      <p class="sentence" :class="{ solved }" lang="en">{{ sentence }}</p>
      <p class="meaning">{{ copy.trial.sentences[index] }}</p>
    </div>
    <AnswerOptions ref="options" v-model="choice" :options="sample.options" :answer="answer" :label="copy.trial.options" option-lang="en" />
    <div class="feedback">
      <p role="status" :data-state="choice === null ? undefined : solved ? 'right' : 'wrong'">{{ feedback }}</p>
      <button v-if="solved" type="button" class="link" @click="another">{{ index ? copy.trial.first : copy.trial.next }}<SiteIcon name="shuffle" /></button>
    </div>
  </section>
</template>
<style scoped>
.card { display: grid; gap: 20px; padding: 32px; border-radius: 24px; background: var(--site-card); box-shadow: var(--site-shadow-card); scroll-margin-top: 120px; }
#practice-example { position: absolute; scroll-margin-top: 160px; }
.sentence { color: var(--site-ink); font-size: 34px; line-height: 46px; font-weight: 700; }
.sentence.solved { color: var(--site-green); }
.meaning { margin-top: 4px; color: var(--site-muted); }
.feedback { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 44px; color: var(--site-muted); }
.feedback p { color: inherit; }
.feedback [data-state] { font-weight: 700; }
.feedback [data-state="right"] { color: var(--site-green); }
.feedback [data-state="wrong"] { color: var(--site-amber); }
:root[data-theme="high-contrast"] .card { outline: 1px solid var(--site-line); }
@media (max-width: 767px) {
  .card { gap: 16px; padding: 20px; border-radius: 20px; scroll-margin-top: 80px; }
  .sentence { font-size: 24px; line-height: 34px; }
  .feedback { display: grid; justify-content: start; gap: 8px; min-height: 27px; }
}
</style>
