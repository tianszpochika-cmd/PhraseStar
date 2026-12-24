<script setup lang="ts">
import {computed} from 'vue'
import {publicReportSummary,revisionText} from '@englishflow/i18n/r5'
import { b10UiLocale } from '../platform/b10-foundation'
const locale=b10UiLocale
const props=defineProps<{report:unknown; preview?:boolean}>()
const t=computed(()=>revisionText(locale.value))
const fields=computed(()=>publicReportSummary(props.report,locale.value))
</script>
<template>
  <view class="share-fields">
    <view data-public-summary>
      <view class="stat">{{ t.range }}　{{ fields.range }}</view>
      <view class="stat" data-period-copy>{{ fields.copy }}</view>
      <view class="stat" data-share-counts>{{ t.newCount }} {{ fields.newItems }} · {{ t.reviewCount }} {{ fields.reviewItems }}</view>
      <view v-if="fields.duration" class="stat">{{ t.duration }}　{{ fields.duration }}</view>
      <view class="stat" data-suggestion>{{ t.nextStep }}　{{ fields.suggestion }}</view>
    </view>
    <view v-if="preview" class="r5-notice" data-sharing-scope>
      <text>{{ t.public }}</text>
      <view class="stat">{{ t.audience }}</view><view class="stat">{{ t.noDetail }}</view>
    </view>
  </view>
</template>
<style scoped>
.share-fields { color:var(--r5-ink); font-size:16px; line-height:1.6; overflow-wrap:anywhere; }
.share-fields .stat { margin:9px 0; color:inherit; line-height:1.55; }
.share-fields [data-share-counts] { font-size:20px; font-weight:700; color:var(--r5-accent); }
.share-fields .r5-notice { margin:16px 0; font-size:14px; }
</style>
