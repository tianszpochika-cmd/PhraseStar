<script setup lang="ts">
/** The bar at the top of every page: a back button without words, the title, and one optional control. Tab pages start with their title. */
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import StarSky from './StarSky.vue'
import TopNotice from './TopNotice.vue'
import { backMobile, mobileT } from '../platform/experience'
import { openUniPage } from '../platform/uni-runtime'

const props = withDefaults(defineProps<{
  page: string
  title?: string
  /** The color of the feature, for the sky behind the top of the page. */
  tone?: 'violet' | 'blue' | 'green' | 'orange' | 'pink' | 'gold' | 'gray'
  /** The settings control. Pass false for an empty trail, which a page can fill through the `trail` slot. */
  showSettings?: boolean
  /** Page-owned back step. Return true to stay on the route. Omitted pages use backMobile. */
  onBack?: () => boolean
}>(), {
  showSettings: true,
  tone: 'violet',
})

function pressBack(): void {
  if (props.onBack?.() === true) return
  backMobile()
}

const isTab = computed(() => ['home', 'learn', 'b2-practice', 'profile'].includes(props.page))
const heading = computed(() => props.title ?? mobileT(`pages.${props.page}.short`))
</script>

<template>
  <view class="mobile-page-header">
    <StarSky :tone="tone" page />
    <TopNotice />
    <view class="mobile-topbar ios-nav">
      <button v-if="!isTab" tabindex="0" role="button" class="mobile-back ios-round" :aria-label="mobileT('back')" @click="pressBack"><AppIcon name="back" :size="24" /></button>
      <text class="mobile-nav-title" :class="isTab ? 'ios-nav-large' : 'ios-nav-title'" role="heading" aria-level="1">{{ heading }}</text>
      <button v-if="showSettings" tabindex="0" role="button" class="mobile-settings ios-round" :aria-label="mobileT('settings')" @click="openUniPage('/pages/settings/settings')"><AppIcon name="gear" :size="22" /></button>
      <view v-else class="mobile-trail" :aria-hidden="$slots.trail ? false : true"><slot name="trail" /></view>
    </view>
  </view>
</template>

<style scoped>
.mobile-trail { display: flex; flex: 0 0 auto; align-items: center; justify-content: flex-end; min-width: 32px; height: 44px; }
</style>
