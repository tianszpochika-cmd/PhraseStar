<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import { placementReviewText } from '@englishflow/i18n/placement-review'
import { computed, ref, watch } from 'vue'
import { mobileLearnerContentApi } from '../api/learner-content'
import { parsePlacementReview, placementExplanation, type PlacementReviewItem } from '../domain/placement-review'
import { useMobileExperience } from '../platform/experience'
import { mobileI18n } from '../platform/v2-foundation'

/** Explains a finished placement question by question. The result above never waits for it. */
const props = defineProps<{ reportId: string }>()
const { experienceStyle } = useMobileExperience()
const copy = computed(() => { void experienceStyle.value; return placementReviewText(mobileI18n.locale) })
const state = ref<'loading' | 'ready' | 'unavailable'>('loading')
const items = ref<PlacementReviewItem[]>([])
const opened = ref<number[]>([])
const allRight = computed(() => items.value.every(item => item.correct))
let request = 0

async function load(): Promise<void> {
  const current = ++request
  state.value = 'loading'
  items.value = []
  const review = await mobileLearnerContentApi.readPlacementReview(props.reportId).then(parsePlacementReview).catch(() => null)
  if (current !== request) return
  items.value = review ?? []
  opened.value = items.value.filter(item => !item.correct).map(item => item.sequence)
  state.value = review ? 'ready' : 'unavailable'
}
function toggle(sequence: number): void {
  opened.value = opened.value.includes(sequence) ? opened.value.filter(item => item !== sequence) : [...opened.value, sequence]
}
watch(() => props.reportId, load, { immediate: true })
</script>

<template>
  <view id="placement-review" class="placement-review" :style="experienceStyle">
    <text class="placement-review-title" role="heading" aria-level="2">{{ copy.title }}</text>
    <text v-if="state === 'loading'" class="placement-review-note" role="status">{{ copy.loading }}</text>
    <view v-else-if="state === 'unavailable'"><text class="placement-review-note" role="status">{{ copy.unavailable }}</text><button id="placement-review-retry" class="placement-review-retry" role="button" tabindex="0" @click="load"><AppIcon name="refresh" :size="18" />{{ copy.retry }}</button></view>
    <template v-else>
      <text class="placement-review-note">{{ allRight ? copy.allRight : copy.lead }}</text>
      <view class="placement-review-list">
        <view v-for="item in items" :key="item.sequence" class="placement-review-item">
          <button :id="`placement-review-${item.sequence}`" class="placement-review-question" role="button" tabindex="0" :aria-expanded="opened.includes(item.sequence)" @click="toggle(item.sequence)">
            <text class="placement-review-number">{{ item.sequence }}</text>
            <text class="placement-review-stem">{{ item.stem }}</text>
            <text class="placement-review-mark" :class="{ 'is-right': item.correct }">{{ item.correct ? copy.right : copy.wrong }}</text>
          </button>
          <view v-if="opened.includes(item.sequence)" class="placement-review-detail">
            <view v-if="!item.correct" class="placement-review-fact"><text class="placement-review-label">{{ copy.chosen }}</text><text class="placement-review-value">{{ item.chosen ?? copy.noChoice }}</text></view>
            <view class="placement-review-fact"><text class="placement-review-label">{{ copy.answer }}</text><text class="placement-review-value is-answer">{{ item.answer }}</text></view>
            <text class="placement-review-explanation">{{ placementExplanation(item, mobileI18n.locale) ?? copy.noExplanation }}</text>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<style scoped>
.placement-review { flex: none; margin-top: 28px; text-align: left; }
.placement-review-title { display: block; color: var(--yx-text-primary); font-size: 20px; font-weight: 650; line-height: 30px; }
.placement-review-note { display: block; margin-top: 4px; color: var(--yx-text-secondary); font-size: 14px; line-height: 22px; }
.placement-review-list { margin-top: 12px; padding: 4px 16px; border: 1px solid var(--yx-r4-glass-border); border-radius: 22px; background: var(--yx-surface-card); }
.placement-review-item + .placement-review-item { border-top: 1px solid var(--yx-border); }
.placement-review .placement-review-question { display: flex; box-sizing: border-box; width: 100%; min-height: 48px; align-items: flex-start; gap: 10px; margin: 0; padding: 12px 0; border: 0; border-radius: 0; background: transparent; color: var(--yx-text-primary); font: inherit; font-size: 16px; line-height: 24px; text-align: left; }
.placement-review button::after { border: 0; }
.placement-review button:focus-visible { outline: 2px solid var(--yx-focus); outline-offset: 2px; }
.placement-review-number { flex: none; min-width: 20px; color: var(--yx-brand); font-weight: 650; }
.placement-review-stem { flex: 1 1 0; min-width: 0; font-weight: 600; white-space: normal; overflow-wrap: anywhere; }
.placement-review-mark { flex: none; color: var(--yx-danger); font-size: 14px; font-weight: 650; }
.placement-review-mark.is-right { color: var(--yx-success); }
.placement-review-detail { display: grid; gap: 6px; padding: 0 0 16px 30px; font-size: 15px; line-height: 24px; }
.placement-review-fact { display: flex; gap: 10px; }
.placement-review-label { flex: none; color: var(--yx-text-secondary); }
.placement-review-value { min-width: 0; color: var(--yx-text-primary); overflow-wrap: anywhere; }
.placement-review-value.is-answer { font-weight: 650; }
.placement-review-explanation { color: var(--yx-text-primary); overflow-wrap: anywhere; }
.placement-review .placement-review-retry { display: inline-flex; min-height: 44px; align-items: center; margin: 8px 0 0; padding: 0; border: 0; background: transparent; color: var(--yx-brand); font: inherit; font-size: 16px; font-weight: 650; line-height: 24px; }
</style>
