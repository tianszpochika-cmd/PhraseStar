<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { backMobile, mobileT } from '../platform/experience'
import { openUniPage } from '../platform/uni-runtime'

const props = withDefaults(defineProps<{
  page: string
  kicker?: string
  title?: string
  description?: string
  compact?: boolean
  /** Decorative 22×22 icon inside the 44×44 back control. Omitted pages keep the text chevron. */
  backIconSrc?: string
  /** Existing pages keep the settings control. Pass false for a 44×44 empty trail. */
  showSettings?: boolean
  /** Page-owned back step. Return true to stay on the route. Omitted pages use backMobile. */
  onBack?: () => boolean
}>(), {
  showSettings: true,
})

function pressBack(): void {
  if (props.onBack?.() === true) return
  backMobile()
}

const isTab = computed(() => ['home', 'learn', 'b2-practice', 'growth', 'profile'].includes(props.page))
const isAuth = computed(() => ['login', 'register', 'reset-password'].includes(props.page))
const navTitleMode = computed(() => Boolean(props.compact && props.title && props.showSettings === false && !isTab.value && !isAuth.value))
</script>

<template>
  <view class="mobile-page-header" :class="{ 'mobile-page-header--nav-title': navTitleMode }">
    <view class="mobile-topbar" :class="{ 'mobile-topbar--nav': navTitleMode, 'mobile-topbar--tab': isTab }">
      <view v-if="isAuth" class="mobile-wordmark"><image class="approved-logo" mode="aspectFit" src="/static/r5/logo.png" aria-hidden="true" /><view class="brand-pair"><text>{{ mobileT('brand') }}</text><text class="english-mark">PhraseStar</text></view></view>
      <view v-else-if="isTab" class="mobile-tab-spacer" aria-hidden="true"></view>
      <button tabindex="0" role="button" v-else class="mobile-back ios-round" :aria-label="mobileT('back')" @click="pressBack"><AppIcon name="back" :size="22" /></button>
      <text v-if="navTitleMode" class="mobile-nav-title ios-nav-title" role="heading" aria-level="1">{{ title }}</text>
      <text v-if="isAuth" class="mobile-topbar-note">{{ mobileT('authTag') }}</text>
      <button tabindex="0" role="button" v-else-if="showSettings" class="mobile-settings ios-round" :aria-label="mobileT('settings')" @click="openUniPage('/pages/settings/settings')"><AppIcon name="gear" :size="21" /></button>
      <view v-else class="mobile-trail" :aria-hidden="$slots.trail ? false : true"><slot name="trail" /></view>
    </view>
    <view v-if="!navTitleMode" class="mobile-intro" :class="{ 'mobile-intro--tab': isTab, 'mobile-intro--compact': compact }">
      <view class="mobile-intro-copy">
        <text v-if="kicker" class="mobile-kicker">{{ kicker }}</text>
        <text class="mobile-page-title" role="heading" aria-level="1">{{ title ?? mobileT(`pages.${page}.title`) }}</text>
        <text class="mobile-page-description">{{ description ?? mobileT(`pages.${page}.description`) }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.mobile-intro { padding: 0 0 18px; }
.mobile-intro--compact .mobile-page-description { display: none; }
/* Tab pages put the large title beside the settings control, as iOS does. */
.mobile-topbar--tab + .mobile-intro { margin-top: -56px; padding-right: 60px; }
.mobile-tab-spacer, .mobile-trail { flex: 0 0 44px; width: 44px; min-width: 44px; height: 44px; }
.mobile-topbar--nav { justify-content: space-between; }
.approved-logo { width: 38px; height: 38px; flex-shrink: 0; }
.brand-pair { display: flex; flex-direction: column; line-height: 1.25; }
.english-mark { font-size: 11px; color: var(--r5-accent); }
</style>
