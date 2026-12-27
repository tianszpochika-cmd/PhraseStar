<script setup lang="ts">
import { firstReleaseText, type HeldFeature } from '@englishflow/i18n/first-release'
import { computed, defineAsyncComponent, ref } from 'vue'
import { onHide, onLoad, onShow } from '@dcloudio/uni-app'
import { useSessionStore } from '../../stores/session'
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

const session = useSessionStore()
const practiceRequested = ref(false)
// #ifdef H5
import { parseSkillRepairLink, type SkillRepairLink } from '../../../../../packages/domain/src/local-practice/repair-link'
const repair = ref<SkillRepairLink>()
// #endif
const gamesRequested = ref(false)
const commerceRequested = ref(false)
const roomRequested = ref(false)
const allowedRevision = ref<number | null>(null)
let visibility = 0
// #ifdef H5
const LocalStudyRoom = import.meta.env.DEV && import.meta.env.VITE_LOCAL_ROOM === '1'
  ? defineAsyncComponent(() => import('../../components/LocalStudyRoom.vue')) : null
const roomOwner = computed(() => LocalStudyRoom && roomRequested.value && window.location.hostname === '127.0.0.1'
  && allowedRevision.value === session.identityRevision && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending ? session.verifiedSubject : null)
const LocalMembership = import.meta.env.DEV && import.meta.env.VITE_LOCAL_COMMERCE === '1'
  ? defineAsyncComponent(() => import('../../components/LocalMembership.vue')) : null
const commerceOwner = computed(() => LocalMembership && commerceRequested.value && window.location.hostname === '127.0.0.1'
  && allowedRevision.value === session.identityRevision && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending ? session.verifiedSubject : null)
const LocalGameLab = import.meta.env.DEV && import.meta.env.VITE_LOCAL_GAMES === '1'
  ? defineAsyncComponent(() => import('../../components/LocalGameLab.vue')) : null
const gameOwner = computed(() => LocalGameLab && gamesRequested.value && window.location.hostname === '127.0.0.1'
  && allowedRevision.value === session.identityRevision && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending ? session.verifiedSubject : null)
const LocalPractice = import.meta.env.DEV && import.meta.env.VITE_LOCAL_PRACTICE === '1'
  ? defineAsyncComponent(() => import('../../components/LocalPractice.vue')) : null
const practiceOwner = computed(() => LocalPractice && practiceRequested.value && window.location.hostname === '127.0.0.1'
  && allowedRevision.value === session.identityRevision && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending ? session.verifiedSubject : null)
// #endif
const inPractice = computed(() => {
  // #ifdef H5
  return Boolean(practiceOwner.value || gameOwner.value || commerceOwner.value)
  // #endif
  // #ifndef H5
  return false
  // #endif
})
onLoad((params) => {
  feature.value = notOpenFeature(params?.feature)
  gamesRequested.value = params?.localGames === '1' && feature.value === 'games'
  commerceRequested.value = params?.localCommerce === '1' && feature.value === 'membership'
  roomRequested.value = params?.localRoom === '1' && feature.value === 'rooms'
  practiceRequested.value = params?.localPractice === '1' && ['listening', 'speaking', 'writing'].includes(feature.value)
  // #ifdef H5
  repair.value = practiceRequested.value ? parseSkillRepairLink(params?.repair) : undefined
  // #endif
})
onShow(async () => {
  const run = ++visibility
  if (await ensureMobilePageAccess('/pages/not-open/not-open') && run === visibility) {
    allowedRevision.value = session.identityRevision
  }
})
onHide(() => { visibility++; allowedRevision.value = null })
</script>

<template>
  <view class="yx-page not-open-page" :class="themeClass" :style="experienceStyle" :data-motion="experienceMotion" :data-not-open="feature">
    <MobilePageHeader v-if="!inPractice" tone="gold" page="not-open" :title="notice.name" :show-settings="false" />
    <!-- #ifdef H5 -->
    <LocalStudyRoom v-if="roomOwner" :key="roomOwner + '-' + session.identityRevision" />
    <LocalMembership v-if="commerceOwner" :key="commerceOwner + '-' + session.identityRevision" />
    <LocalGameLab v-if="gameOwner" :key="gameOwner + '-' + session.identityRevision" />
    <LocalPractice v-if="practiceOwner" :key="practiceOwner" :subject="practiceOwner" :section="feature" :repair="repair" />
    <!-- #endif -->
    <view v-if="!inPractice" class="not-open-body">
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
