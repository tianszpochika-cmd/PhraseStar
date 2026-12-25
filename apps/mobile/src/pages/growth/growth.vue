<script setup lang="ts">
import GlassTabBar from '../../components/GlassTabBar.vue'
import { firstReleaseText } from '@englishflow/i18n/first-release'
import { computed } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import PageGestures from '../../components/PageGestures.vue'
import AppIcon from '../../components/AppIcon.vue'
import MobilePageHeader from '../../components/MobilePageHeader.vue'
import { ensureMobilePageAccess } from '../../auth/navigation'
import { b10ThemeMode, b10UiLocale } from '../../platform/b10-foundation'
import { mobileT, useMobileExperience } from '../../platform/experience'
import { openUniPage } from '../../platform/uni-runtime'

/** The growth tab in the first release: what the learner can already look back on (ADR-0032). */
const { experienceStyle, experienceMotion } = useMobileExperience()
const themeClass = computed(() => `b10-theme--${b10ThemeMode.value}`)
const copy = computed(() => firstReleaseText(b10UiLocale.value))
const REPORT = '/pages/b10-report/b10-report'
const rows = [
  { key: 'daily', icon: 'calendar', tone: 'violet', url: `${REPORT}?view=daily` },
  { key: 'weekly', icon: 'chart', tone: 'green', url: `${REPORT}?view=weekly` },
  { key: 'mistakes', icon: 'list', tone: 'orange', url: REPORT },
] as const

onShow(async () => { await ensureMobilePageAccess('/pages/growth/growth') })
</script>

<template>
  <view class="yx-page growth-page" :class="themeClass" :style="experienceStyle" :data-motion="experienceMotion">
    <PageGestures />
    <view class="growth-shell">
      <MobilePageHeader page="growth" :title="mobileT('pages.growth.short')" />
      <view class="ios-group ios-appear">
        <button v-for="row in rows" :key="row.key" type="button" tabindex="0" class="ios-row" @click="openUniPage(row.url)">
          <view class="ios-tile" :class="`ios-tile--${row.tone}`" aria-hidden="true"><AppIcon :name="row.icon" :size="20" /></view>
          <view class="ios-row__copy">
            <text class="ios-row__title">{{ copy.growthRows[row.key].title }}</text>
          </view>
          <AppIcon name="chev" :size="18" />
        </button>
      </view>
    </view>
    <GlassTabBar :active="2" />
  </view>
</template>

<style scoped lang="scss">
.growth-shell { display: flex; flex-direction: column; gap: 16px; width: 100%; max-width: 720px; margin: 0 auto; }
</style>
