<script setup lang="ts">
import { getCurrentInstance, watch } from 'vue'
import { onPullDownRefresh, onShow, onTabItemTap } from '@dcloudio/uni-app'
import { getUniRuntime } from '../platform/uni-runtime'
import { mobileT } from '../platform/experience'
import { haptic } from '../platform/touch'

/**
 * Page-level gestures: pull down to read again (also turn it on for the page in pages.json),
 * and tap the current tab again to go back to the top. Each has a button or a scroll that does the same.
 */
const props = defineProps<{ refresh?: () => unknown; paused?: boolean }>()
type Runtime = { stopPullDownRefresh?: () => void; showToast?: (options: { title: string; icon: 'none'; duration: number }) => void; pageScrollTo?: (options: { scrollTop: number; duration: number }) => void }
const runtime = () => getUniRuntime() as unknown as Runtime
/** iOS keeps the spinner a moment, so a quick answer does not look like a dropped gesture. */
const SHORTEST_MS = 450
let shownAt = 0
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

onShow(() => { shownAt = Date.now(); runtime().stopPullDownRefresh?.() })
onPullDownRefresh(async () => {
  if (busy) return
  busy = true
  const started = Date.now()
  haptic()
  let failed = false
  try { failed = await props.refresh?.() === false } catch { /* The page shows its own error. */ } finally {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, SHORTEST_MS - (Date.now() - started))))
    busy = false
    runtime().stopPullDownRefresh?.()
    if (failed) runtime().showToast?.({ title: mobileT('refreshFailed'), icon: 'none', duration: 2400 })
  }
})
/** Opening a tab reports a tap too. Only a tap on a page that was already open scrolls. */
onTabItemTap(() => { if (Date.now() - shownAt > 500) runtime().pageScrollTo?.({ scrollTop: 0, duration: 260 }) })
</script>

<template><view class="page-gestures" aria-hidden="true"></view></template>

<style scoped>.page-gestures { display: none; }</style>
