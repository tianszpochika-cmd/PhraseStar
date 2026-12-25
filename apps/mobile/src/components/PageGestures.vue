<script setup lang="ts">
import { getCurrentInstance, watch } from 'vue'
import { getUniRuntime } from '../platform/uni-runtime'
import { onPagePull, onPageShow } from '../platform/page-show'
import { haptic, refreshFailed } from '../platform/touch'

/** Pull down to read again. Also turn it on for the page in pages.json. */
const props = defineProps<{ refresh?: () => unknown; paused?: boolean }>()
type Runtime = { stopPullDownRefresh?: () => void }
const runtime = () => getUniRuntime() as unknown as Runtime
/** iOS keeps the spinner a moment, so a quick answer does not look like a dropped gesture. */
const SHORTEST_MS = 450
let busy = false

// #ifdef APP-PLUS
/** The native pull swallows downward gestures, so a sheet over the page has to switch it off to be pulled down itself. */
interface PageView { setStyle?: (style: unknown) => void }
const page = getCurrentInstance()?.proxy as { $scope?: { $getAppWebview?: () => PageView }; $root?: { $scope?: { $getAppWebview?: () => PageView } } } | null | undefined
watch(() => props.paused, (paused) => {
  if (!props.refresh) return
  const view = (page?.$scope ?? page?.$root?.$scope)?.$getAppWebview?.()
  view?.setStyle?.({ pullToRefresh: paused ? { support: false } : { support: true, style: 'circle', color: '#7a5cf0', offset: '92px' } })
})
// #endif

onPageShow(() => { runtime().stopPullDownRefresh?.() })
onPagePull(async () => {
  if (busy) return
  busy = true
  const started = Date.now()
  haptic()
  let failed = false
  try { failed = await props.refresh?.() === false } catch { /* The page shows its own error. */ } finally {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, SHORTEST_MS - (Date.now() - started))))
    busy = false
    runtime().stopPullDownRefresh?.()
    if (failed) refreshFailed()
  }
})
</script>

<template><view class="page-gestures" aria-hidden="true"></view></template>

<style scoped>.page-gestures { display: none; }</style>
