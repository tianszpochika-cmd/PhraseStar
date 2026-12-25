<script setup lang="ts">
import { firstReleaseText, type HeldFeature } from '@englishflow/i18n/first-release'
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import StarArt from '../../components/StarArt.vue'
import MobilePageHeader from '../../components/MobilePageHeader.vue'
import { ensureMobilePageAccess } from '../../auth/navigation'
import { notOpenFeature } from '../../domain/first-release'
import { b10ThemeMode, b10UiLocale } from '../../platform/b10-foundation'
import { useMobileExperience } from '../../platform/experience'

/** One notice for every page outside the first release. The navigation guard sends them here (ADR-0032). */
const { experienceStyle, experienceMotion } = useMobileExperience()
const themeClass = computed(() => `b10-theme--${b10ThemeMode.value}`)
const copy = computed(() => firstReleaseText(b10UiLocale.value))
const feature = ref<HeldFeature>('growth')
const notice = computed(() => copy.value.features[feature.value])

onLoad((params) => { feature.value = notOpenFeature(params?.feature) })
onShow(async () => { await ensureMobilePageAccess('/pages/not-open/not-open') })
</script>

<template>
  <view class="yx-page not-open-page" :class="themeClass" :style="experienceStyle" :data-motion="experienceMotion" :data-not-open="feature">
    <MobilePageHeader tone="gold" page="not-open" :title="notice.name" :show-settings="false" />
    <view class="not-open-body">
      <view class="not-open-card" role="status">
        <StarArt :name="feature === 'membership' ? 'done' : 'day'" :size="168" live />
        <text class="not-open-badge">{{ feature === 'membership' ? copy.freeBadge : copy.badge }}</text>
        <text class="not-open-title" role="heading" aria-level="2">{{ notice.title }}</text>
        <text class="not-open-reason">{{ notice.reason }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped lang="scss">
.not-open-page.yx-page { padding-inline: 18px; background-color: var(--yx-r4-page-color, var(--yx-surface-page)); background-image: var(--yx-profile-page-image); }
.not-open-body { display: flex; flex-direction: column; gap: 20px; width: 100%; max-width: 520px; margin: 48px auto 0; }
.not-open-card { display: flex; flex-direction: column; align-items: center; padding: 28px 20px; border: 1px solid var(--yx-profile-glass-border); border-radius: 20px; background: var(--yx-profile-glass); box-shadow: var(--yx-profile-card-shadow); text-align: center; }
.not-open-badge { color: var(--yx-brand); font-size: 13px; font-weight: 700; line-height: 20px; }
.not-open-title { margin-top: 4px; color: var(--yx-text-primary); font-size: 22px; font-weight: 700; line-height: 32px; }
.not-open-reason { max-width: 320px; margin-top: 8px; color: var(--yx-text-secondary); font-size: 15px; line-height: 24px; }
</style>
