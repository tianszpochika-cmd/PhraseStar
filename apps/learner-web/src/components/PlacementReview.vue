<script setup lang="ts">
import { placementReviewText } from '@englishflow/i18n/placement-review'
import { computed, ref, watch } from 'vue'
import { learnerContentPort } from '../api/learner-content'
import { parsePlacementReview, placementExplanation, type PlacementReviewItem } from '../domain/placement-review'
import { useLearningUi } from '../platform/learning-ui'

/** Explains a finished placement question by question. The result above never waits for it. */
const props = defineProps<{ reportId: string }>()
const ui = useLearningUi()
const copy = computed(() => placementReviewText(ui.locale.value))
const state = ref<'loading' | 'ready' | 'unavailable'>('loading')
const items = ref<PlacementReviewItem[]>([])
const allRight = computed(() => items.value.every((item) => item.correct))
const heading = ref<HTMLElement>()
let request = 0

async function load(): Promise<void> {
  const current = ++request
  state.value = 'loading'
  items.value = []
  const review = await learnerContentPort.readPlacementReview(props.reportId).then(parsePlacementReview).catch(() => null)
  if (current !== request) return
  items.value = review ?? []
  state.value = review ? 'ready' : 'unavailable'
}
/** The button goes away while loading, so focus moves to the heading. */
function retry(): void {
  heading.value?.focus()
  void load()
}
watch(() => props.reportId, load, { immediate: true })
</script>
<template>
  <section class="info-card placement-review" aria-labelledby="placement-review-title">
    <h3 id="placement-review-title" ref="heading" tabindex="-1">{{ copy.title }}</h3>
    <p v-if="state === 'loading'" role="status">{{ copy.loading }}</p>
    <div v-else-if="state === 'unavailable'" role="status"><p>{{ copy.unavailable }}</p><button class="button button--secondary" type="button" @click="retry">{{ copy.retry }}</button></div>
    <template v-else>
      <p>{{ allRight ? copy.allRight : copy.lead }}</p>
      <ol>
        <li v-for="item in items" :key="item.sequence">
          <details :open="!item.correct">
            <summary><span class="number">{{ item.sequence }}</span><span class="stem" lang="en">{{ item.stem }}</span><span class="mark" :data-correct="item.correct">{{ item.correct ? copy.right : copy.wrong }}</span></summary>
            <dl>
              <div v-if="!item.correct"><dt>{{ copy.chosen }}</dt><dd :lang="item.chosen ? 'en' : undefined">{{ item.chosen ?? copy.noChoice }}</dd></div>
              <div><dt>{{ copy.answer }}</dt><dd class="answer" lang="en">{{ item.answer }}</dd></div>
            </dl>
            <p class="explanation">{{ placementExplanation(item, ui.locale.value) ?? copy.noExplanation }}</p>
          </details>
        </li>
      </ol>
    </template>
  </section>
</template>
<style scoped>
.placement-review > h3 { margin-top: 0 !important; margin-bottom: var(--v2-space-2) !important; }
ol { margin: var(--v2-space-4) 0 0; padding: 0; list-style: none; }
li { border-top: 1px solid var(--v2-line); }
/* The shell frames every <details> as a card. Here the list rows already separate them. */
.placement-review details { padding: 0; border: 0; border-radius: 0; background: none; }
summary { display: flex; align-items: flex-start; gap: var(--v2-space-3); min-height: 48px; padding: var(--v2-space-3) 0; box-sizing: border-box; cursor: pointer; list-style: none; line-height: 1.6; }
summary::-webkit-details-marker { display: none; }
summary:focus-visible { outline: 2px solid var(--v2-brand); outline-offset: 2px; border-radius: var(--v2-radius-md); }
.number { flex: none; width: 21px; color: var(--v2-brand); font-weight: 700; }
.stem { flex: 1; min-width: 0; color: var(--v2-ink); font-weight: 600; overflow-wrap: break-word; }
.mark { flex: none; color: var(--v2-bad); font-size: var(--v2-text-sm); font-weight: 700; }
.mark[data-correct='true'] { color: var(--v2-ok); }
dl, .placement-review .explanation { margin: 0 0 var(--v2-space-3) 33px; font-size: var(--v2-text-sm); }
dl { display: flex; flex-wrap: wrap; gap: var(--v2-space-2) var(--v2-space-6); }
dl div { display: flex; gap: var(--v2-space-2); min-width: 0; }
dt { flex: none; color: var(--v2-mut); }
dd { margin: 0; min-width: 0; color: var(--v2-ink); overflow-wrap: break-word; }
dd.answer { font-weight: 700; }
.explanation { padding-bottom: var(--v2-space-2); }
</style>
