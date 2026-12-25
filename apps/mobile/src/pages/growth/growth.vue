<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import MobilePageHeader from '../../components/MobilePageHeader.vue'
import SkeletonScreen from '../../components/SkeletonScreen.vue'
import { ensureMobilePageAccess } from '../../auth/navigation'
import { mobileT, useMobileExperience } from '../../platform/experience'

/** An old address. What the growth tab listed is on the profile page, and the page check sends people there (domain/first-release.ts). */
const { experienceStyle, experienceMotion } = useMobileExperience()

onShow(async () => { await ensureMobilePageAccess('/pages/growth/growth') })
</script>

<template>
  <view class="yx-page growth-page" :style="experienceStyle" :data-motion="experienceMotion">
    <MobilePageHeader page="growth" :title="mobileT('pages.profile.short')" :show-settings="false" />
    <SkeletonScreen :label="mobileT('profile.loading')" />
  </view>
</template>
