<script setup lang="ts">
import { firstReleaseText, type HeldFeature } from '@englishflow/i18n/first-release'
import { computed, defineAsyncComponent } from 'vue'
import { useRoute } from 'vue-router'
import { parseSkillRepairLink } from '../../../../packages/domain/src/local-practice/repair-link'
import { useSessionStore } from '../stores/session'
import AppIcon, { type AppIconName } from '../components/AppIcon.vue'
import { useExperienceText } from '../platform/experience-ui'
import { useLearningUi } from '../platform/learning-ui'

/** The one page every feature outside the first release resolves to. */
const props = defineProps<{ feature: HeldFeature }>()
const route = useRoute()
const repair = computed(() => parseSkillRepairLink(route.query.repair))
const session = useSessionStore()
const LocalStudyRoom = import.meta.env.DEV && import.meta.env.VITE_LOCAL_ROOM === '1'
  ? defineAsyncComponent(() => import('../components/LocalStudyRoom.vue')) : null
const showRoom = computed(() => LocalStudyRoom && window.location.hostname === '127.0.0.1'
  && route.query.localRoom === '1' && props.feature === 'growth' && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending)
const LocalMembership = import.meta.env.DEV && import.meta.env.VITE_LOCAL_COMMERCE === '1'
  ? defineAsyncComponent(() => import('../components/LocalMembership.vue')) : null
const showCommerce = computed(() => LocalMembership && window.location.hostname === '127.0.0.1'
  && route.query.localCommerce === '1' && props.feature === 'membership' && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending)
const LocalGameLab = import.meta.env.DEV && import.meta.env.VITE_LOCAL_GAMES === '1'
  ? defineAsyncComponent(() => import('../components/LocalGameLab.vue')) : null
const showGames = computed(() => LocalGameLab && window.location.hostname === '127.0.0.1'
  && route.query.localGames === '1' && props.feature === 'growth' && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending)
const LocalAiLab = import.meta.env.DEV && import.meta.env.VITE_LOCAL_AI === '1'
  ? defineAsyncComponent(() => import('../components/LocalAiLab.vue')) : null
const showLab = computed(() => LocalAiLab && window.location.hostname === '127.0.0.1'
  && route.query.localAi === '1' && props.feature === 'writing' && session.isLearningReady
  && !session.learningConsentWithdrawn && !session.deletionPending)
const LocalPractice = import.meta.env.DEV && import.meta.env.VITE_LOCAL_PRACTICE === '1'
  ? defineAsyncComponent(() => import('../components/LocalPractice.vue')) : null
const practiceOwner = computed(() => LocalPractice && window.location.hostname === '127.0.0.1'
  && route.query.localPractice === '1' && ['listening', 'speaking', 'writing'].includes(props.feature)
  && session.isLearningReady && !session.learningConsentWithdrawn && !session.deletionPending
  ? session.principal?.subject : null)
const ui = useLearningUi()
const t = useExperienceText()
const copy = computed(() => firstReleaseText(ui.locale.value))
const notice = computed(() => copy.value.features[props.feature])
const icons: Record<HeldFeature, AppIconName> = { listening: 'headphones', speaking: 'mic', writing: 'pen', growth: 'globe', games: 'spark', rooms: 'user', avatar: 'user', membership: 'wallet' }
type Way = { name: string; key: string; icon: AppIconName }
const practice: Way[] = [
  { name: 'vocabulary', key: 'vocabulary', icon: 'cards' },
  { name: 'b3-reading', key: 'reading', icon: 'book' },
  { name: 'b3-grammar', key: 'grammar', icon: 'spark' },
]
const growth: Way[] = [
  { name: 'b2-report', key: 'report', icon: 'chart' },
  { name: 'mistakes', key: 'mistakes', icon: 'bookmark' },
  { name: 'plan-map', key: 'plan', icon: 'route' },
]
const ways = computed(() => props.feature === 'growth' ? growth : practice)
</script>

<template>
  <LocalStudyRoom v-if="LocalStudyRoom && showRoom" :key="session.authGeneration" />
  <LocalMembership v-else-if="LocalMembership && showCommerce" :key="session.authGeneration" />
  <LocalGameLab v-else-if="LocalGameLab && showGames" :key="session.authGeneration" />
  <LocalAiLab v-else-if="LocalAiLab && showLab" :key="session.authGeneration" />
  <LocalPractice v-else-if="LocalPractice && practiceOwner" :key="practiceOwner + (repair || '')" :subject="practiceOwner"
    :section="feature" :repair="repair" />
  <section v-else class="v2-page not-open" aria-labelledby="not-open-title" :data-not-open="feature">
    <article class="info-card not-open__notice">
      <span class="not-open__icon" aria-hidden="true"><AppIcon :name="icons[feature]" :size="28" /></span>
      <div>
        <p class="not-open__badge">{{ feature === 'membership' ? copy.freeBadge : copy.badge }}</p>
        <h1 id="not-open-title">{{ notice.title }}</h1>
        <p>{{ notice.reason }}</p>
        <RouterLink class="button button--primary" :to="{ name: 'today' }">{{ copy.back }}</RouterLink>
      </div>
    </article>
    <nav class="info-card not-open__ways" aria-labelledby="not-open-ways">
      <h2 id="not-open-ways">{{ copy.alternatives }}</h2>
      <RouterLink v-for="way in ways" :key="way.name" :to="{ name: way.name }"><AppIcon :name="way.icon" :size="20" /><span>{{ t(way.key) }}</span><AppIcon name="arrow" :size="16" /></RouterLink>
    </nav>
  </section>
</template>

<style scoped>
.not-open { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: var(--v2-space-5); align-items: start; }
.not-open__notice { display: flex; gap: var(--v2-space-5); align-items: flex-start; }
.not-open__icon { flex: none; display: grid; place-items: center; width: 56px; height: 56px; border-radius: var(--v2-radius-lg); background: var(--v2-soft); color: var(--v2-brand); }
.not-open__badge { margin: 0; color: var(--v2-brand); font-size: var(--v2-text-sm); font-weight: 700; }
.not-open h1 { margin: var(--v2-space-1) 0 var(--v2-space-2); color: var(--v2-ink); font-size: 24px; line-height: 1.4; }
.not-open h1 + p { max-width: 36em; margin: 0 0 var(--v2-space-5); color: var(--v2-mut); font-size: var(--v2-text-md); line-height: 1.7; }
.not-open__ways h2 { margin: 0 0 var(--v2-space-2); color: var(--v2-ink); font-size: var(--v2-text-md); }
.not-open__ways a { display: flex; align-items: center; gap: var(--v2-space-3); min-height: 52px; border-top: 1px solid var(--v2-line); color: var(--v2-ink); font-weight: 600; text-decoration: none; }
.not-open__ways a span { flex: 1; }
.not-open__ways a :first-child { color: var(--v2-brand); }
.not-open__ways a:hover { color: var(--v2-brand); }
.not-open a:focus-visible { outline: 2px solid var(--v2-brand); outline-offset: 2px; border-radius: var(--v2-radius-md); }
@media (max-width: 900px) { .not-open { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 480px) { .not-open__notice { flex-direction: column; gap: var(--v2-space-4); } }
</style>
