<script setup lang="ts">
import {computed} from 'vue'
import {publicReportSummary,revisionText} from '@englishflow/i18n/r5'
import { useLearningUi } from '../platform/learning-ui'
const locale=useLearningUi().locale
const props=defineProps<{report:unknown; preview?:boolean}>()
const t=computed(()=>revisionText(locale.value))
const fields=computed(()=>publicReportSummary(props.report,locale.value))
</script>
<template>
  <div class="share-fields">
    <div data-public-summary>
      <p>{{ t.range }}　{{ fields.range }}</p>
      <p data-period-copy>{{ fields.copy }}</p>
      <p data-share-counts>{{ t.newCount }} {{ fields.newItems }} · {{ t.reviewCount }} {{ fields.reviewItems }}</p>
      <p v-if="fields.duration">{{ t.duration }}　{{ fields.duration }}</p>
      <p data-suggestion>{{ t.nextStep }}　{{ fields.suggestion }}</p>
    </div>
    <div v-if="preview" class="r5-notice" data-sharing-scope>
      <strong>{{ t.public }}</strong>
      <p>{{ t.audience }}</p><p>{{ t.noDetail }}</p>
    </div>
  </div>
</template>
<style scoped>
.share-fields { color:var(--r5-ink); font-size:16px; line-height:1.6; overflow-wrap:anywhere; }
.share-fields p { margin:9px 0; color:inherit; line-height:1.55; }
.share-fields [data-share-counts] { font-size:20px; font-weight:700; color:var(--r5-accent); }
.share-fields .r5-notice { margin:16px 0; font-size:14px; }
</style>
