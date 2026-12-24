<script setup lang="ts">
import { firstReleaseText, isHeldBack, type HeldFeature } from '@englishflow/i18n/first-release'
import { computed } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppIcon from '../../components/AppIcon.vue'
import MobilePageHeader from '../../components/MobilePageHeader.vue'
import { ensureMobilePageAccess } from '../../auth/navigation'
import { b10ThemeMode, b10UiLocale } from '../../platform/b10-foundation'
import { useMobileExperience } from '../../platform/experience'
import { openUniPage } from '../../platform/uni-runtime'

/** The growth tab in the first release: what the learner can already look back on (ADR-0032). */
const { experienceStyle, experienceMotion } = useMobileExperience()
const themeClass = computed(() => `b10-theme--${b10ThemeMode.value}`)
const copy = computed(() => firstReleaseText(b10UiLocale.value))
const REPORT = '/pages/b10-report/b10-report'
const rows = [
  { key: 'daily', icon: 'calendar', url: `${REPORT}?view=daily` },
  { key: 'weekly', icon: 'chart', url: `${REPORT}?view=weekly` },
  { key: 'mistakes', icon: 'list', url: REPORT },
] as const
const later = (['games', 'rooms', 'avatar'] satisfies HeldFeature[]).filter(isHeldBack)

onShow(async () => { await ensureMobilePageAccess('/pages/growth/growth') })
</script>

<template>
  <view class="yx-page growth-page" :class="themeClass" :style="experienceStyle" :data-motion="experienceMotion">
    <view class="growth-shell">
      <MobilePageHeader page="growth" kicker="" />
      <view class="growth-card">
        <button v-for="row in rows" :key="row.key" type="button" tabindex="0" class="growth-row" @click="openUniPage(row.url)">
          <view class="growth-icon" aria-hidden="true"><AppIcon :name="row.icon" :size="22" /></view>
          <view class="growth-copy">
            <text class="growth-title">{{ copy.growthRows[row.key].title }}</text>
            <text class="growth-desc">{{ copy.growthRows[row.key].reason }}</text>
          </view>
          <AppIcon class="growth-chev" name="chev" :size="18" />
        </button>
      </view>
      <view v-if="later.length" class="growth-later" data-coming-later>
        <text class="growth-later__title" role="heading" aria-level="2">{{ copy.later }}</text>
        <text class="growth-later__names">{{ later.map((feature) => copy.features[feature].name).join(' · ') }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped lang="scss">
.growth-page.yx-page { padding-inline: 24px; background-color: var(--yx-r4-page-color, var(--yx-surface-page)); background-image: var(--yx-profile-page-image); }
.growth-shell { display: flex; flex-direction: column; gap: 16px; width: 100%; max-width: 720px; margin: 0 auto; }
.growth-card { padding: 6px 20px; border: 1px solid var(--yx-profile-glass-border); border-radius: 24px; background: var(--yx-profile-glass); box-shadow: var(--yx-profile-card-shadow); }
.growth-page.yx-page button.growth-row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 72px; margin: 0; padding: 12px 0; border: 0; border-radius: 0; background: transparent; color: var(--yx-text-primary); font: inherit; line-height: 1.4; text-align: left; white-space: normal; }
.growth-page.yx-page button.growth-row + button.growth-row { border-top: 1px solid var(--yx-border); }
.growth-icon { display: flex; flex: 0 0 44px; align-items: center; justify-content: center; height: 44px; border-radius: 14px; background: var(--yx-brand-soft); color: var(--yx-brand); }
.growth-copy { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
.growth-title { color: var(--yx-text-primary); font-size: 16px; font-weight: 700; line-height: 24px; }
.growth-desc { color: var(--yx-text-secondary); font-size: 13px; line-height: 20px; }
.growth-chev { flex: none; color: var(--yx-text-secondary); }
.growth-later { display: flex; flex-direction: column; gap: 4px; padding: 0 20px; }
.growth-later__title { color: var(--yx-text-secondary); font-size: 13px; font-weight: 700; line-height: 20px; }
.growth-later__names { color: var(--yx-text-secondary); font-size: 14px; line-height: 22px; }
@media (max-width: 359px) { .growth-page.yx-page { padding-inline: 16px; } }
</style>
