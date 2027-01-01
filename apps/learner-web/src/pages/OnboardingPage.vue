<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { apiClient } from '../api/client'
import { dailyQuotaOptions, subTags, targetGoals, type DailyQuotaMinutes, type SubTag } from '../domain/b1'
import { CONSENT_VERSION_UNREAD, emptyConsentChoices, readRequiredConsentPublication, requiredConsentItems, type RequiredConsentPublication } from '../domain/onboarding-consent-copy'
import { currentBirthYearMax, isSubmittableBirthYear } from '../domain/adult-birth-year'
import { canonicalGoalOptions, mapUiGoal, onboardingProgressLabel, prefillSavedTarget, selectOnboardingResumeStep, type CanonicalTargetGoal, type OnboardingResumeStep } from '../domain/onboarding-resume'
import { useLearnerContentStore } from '../stores/learner-content'
import { useSessionStore } from '../stores/session'
import type { AdultGateStatus } from '../auth/gateway-auth'
import { userFacingError } from '../platform/user-facing-error'
import { useLearningUi } from '../platform/learning-ui'
import { verifiedPracticeCopy } from '@englishflow/i18n/verified-practice'

const router = useRouter()
const ui = useLearningUi()
const practiceCopy = computed(() => verifiedPracticeCopy(ui.locale.value === 'en-US'))
const store = useLearnerContentStore()
const session = useSessionStore()
const step = ref<OnboardingResumeStep>('gate')
const birthYear = ref<number | null>(null)
const ageConfirmed = ref(false)
const consentChecked = reactive(emptyConsentChoices())
const consentPublication = ref<RequiredConsentPublication | null>(null)
const targetGoal = ref<CanonicalTargetGoal | null>(null)
const selectedTags = ref<SubTag[]>([])
import { consumeMinutes } from '../platform/goal-handoff'
const initialMinutes = consumeMinutes() ?? 15
const quota = ref<DailyQuotaMinutes>(initialMinutes)
const saving = ref(false)
const savedGoal = ref<CanonicalTargetGoal | null>(null)
const savedQuota = ref<number | null>(null)
const resumeError = ref<string | null>(null)

const goalOptions = computed(() => canonicalGoalOptions(store.onboardingOptions.length ? store.onboardingOptions : targetGoals))
const quotaOptions = computed(() => store.onboardingQuotas.length ? store.onboardingQuotas : dailyQuotaOptions)
const birthYearMax = currentBirthYearMax()
const adultBirthYearValid = computed(() => isSubmittableBirthYear(birthYear.value, birthYearMax))
const targetDirty = computed(() => Boolean(savedGoal.value) && (targetGoal.value !== savedGoal.value || quota.value !== savedQuota.value))
const requiredConsentsChecked = computed(() => requiredConsentItems.every((item) => consentChecked[item.purpose]))
const consentsAlreadyCurrent = computed(() => {
  const consent = store.onboardingResume?.consent
  return consent?.accepted === true && requiredConsentItems.every((item) => !consent.unsatisfiedPurposes.includes(item.purpose))
})
const canContinue = computed(() => {
  if (step.value === 'gate') return adultBirthYearValid.value && ageConfirmed.value
  if (step.value === 'consent') return consentsAlreadyCurrent.value || (requiredConsentsChecked.value && Boolean(consentPublication.value))
  if (step.value === 'assessment') return true
  return Boolean(targetGoal.value && quota.value)
})
let consentVersionRequest = 0

function clearConsentChoices(): void {
  consentVersionRequest += 1
  for (const item of requiredConsentItems) consentChecked[item.purpose] = false
  consentPublication.value = null
}

async function loadConsentPublication(): Promise<void> {
  const request = ++consentVersionRequest
  consentPublication.value = null
  try {
    const raw = await apiClient.request<unknown>('/iam/principal/me')
    if (request !== consentVersionRequest || step.value !== 'consent') return
    consentPublication.value = readRequiredConsentPublication(raw)
  } catch {
    if (request !== consentVersionRequest || step.value !== 'consent') return
    consentPublication.value = null
  }
}
const stepLabel = computed(() => step.value === 'gate' ? '确认成人身份' : step.value === 'consent' ? '必要同意' : step.value === 'assessment' ? '目标已保存' : '选择学习目标')
// The saved facts are read on entry, so right after the age step they still ask for the age.
const progressLabel = computed(() => step.value === 'consent' && store.onboardingResume?.adultGate !== 'PASSED' ? '还需要完成必要同意'
  : store.onboardingResume ? onboardingProgressLabel(store.onboardingResume) : '正在读取已保存进度')
const stepRank = computed(() => step.value === 'gate' ? 0 : step.value === 'consent' ? 1 : step.value === 'goal' ? 2 : 3)
const primaryLabel = computed(() => {
  if (saving.value && step.value !== 'assessment') return step.value === 'goal' ? '正在保存…' : '正在确认…'
  if (step.value === 'assessment') return '开始定级'
  if (step.value === 'goal') return '保存并开始测评'
  return '继续'
})
const targetUnreadable = computed(() => step.value === 'goal' && store.onboardingResume?.target.readable === false)

onMounted(() => { void loadResume() })

async function leaveRejected(): Promise<void> {
  await router.replace({ name: 'forbidden' })
}

function readAdultGate(): AdultGateStatus {
  return session.adultGate
}

async function loadResume(): Promise<void> {
  if (session.adultGate === 'REJECTED') { await leaveRejected(); return }
  resumeError.value = null
  birthYear.value = null
  ageConfirmed.value = false
  clearConsentChoices()
  selectedTags.value = []
  savedGoal.value = null
  savedQuota.value = null
  try {
    const facts = await store.loadOnboardingResume(true)
    if (readAdultGate() === 'REJECTED' || selectOnboardingResumeStep(facts) === 'rejected') { await leaveRejected(); return }
    step.value = selectOnboardingResumeStep(facts)
    const filled = prefillSavedTarget(facts.target)
    if (filled.goal && filled.quota) {
      savedGoal.value = filled.goal
      savedQuota.value = filled.quota
      targetGoal.value = filled.goal
      quota.value = filled.quota
    } else {
      targetGoal.value = null
      quota.value = initialMinutes
    }
    if (step.value === 'goal' || step.value === 'assessment') {
      try { await store.loadOnboarding() } catch { /* the local goal catalog remains usable */ }
    }
    if (step.value === 'consent') void loadConsentPublication()
  } catch (error) {
    resumeError.value = error instanceof Error ? error.message : '已保存进度暂时无法读取。'
    step.value = session.adultGate === 'PASSED' ? 'consent' : 'gate'
    if (step.value === 'consent') void loadConsentPublication()
  }
}

function toggleTag(tag: SubTag): void {
  selectedTags.value = selectedTags.value.includes(tag)
    ? selectedTags.value.filter((item) => item !== tag)
    : selectedTags.value.length < 3 ? [...selectedTags.value, tag] : selectedTags.value
}

function back(): void {
  if (saving.value) return
  if (step.value === 'consent') step.value = 'gate'
  else if (step.value === 'goal') {
    step.value = 'consent'
    clearConsentChoices()
    void loadConsentPublication()
  }
}

async function saveEdits(): Promise<void> {
  const wireGoal = mapUiGoal(targetGoal.value)
  if (!targetDirty.value || !wireGoal || !quota.value || saving.value) return
  saving.value = true
  try {
    if (await store.saveTarget(wireGoal, quota.value)) {
      savedGoal.value = targetGoal.value
      savedQuota.value = quota.value
      step.value = 'assessment'
    }
  } finally {
    saving.value = false
  }
}

async function next(): Promise<void> {
  if (!canContinue.value || saving.value) return
  if (step.value === 'assessment') {
    await router.replace({ name: 'assessment' })
    return
  }
  saving.value = true
  try {
    if (step.value === 'gate') {
      if (!(await session.confirmAdultGate(Number(birthYear.value)))) {
        if (session.adultGate === 'REJECTED') await leaveRejected()
        return
      }
      store.lastError = null
      step.value = 'consent'
      clearConsentChoices()
      void loadConsentPublication()
      return
    }
    if (step.value === 'consent') {
      if (consentsAlreadyCurrent.value) {
        await loadResume()
        return
      }
      const publication = consentPublication.value
      if (!publication) return
      const result = await store.recordRequiredConsents(publication)
      if (result === 'saved') step.value = 'goal'
      if (result === 'changed') await loadResume()
      return
    }
    const wireGoal = mapUiGoal(targetGoal.value)
    if (!wireGoal || !quota.value) return
    if (await store.saveTarget(wireGoal, quota.value)) await router.replace({ name: 'assessment' })
  } finally {
    saving.value = false
  }
}

async function cancel(): Promise<void> {
  if (saving.value) return
  saving.value = true
  await session.logout()
  await router.replace({ name: 'login' })
  saving.value = false
}
</script>

<template>
  <main class="public-page public-page--setup v2-onboard">
    <section class="onboarding-flow v2-onboard-flow" aria-labelledby="onboarding-title" :aria-busy="saving || store.onboardingStatus === 'loading'">
      <header class="onboarding-flow__header v2-onboard-aside">
        <div class="brand">
          <img src="/r5/logo.png" alt="" width="42" height="42" />
          <span class="setup-wordmark">语学星<small>PhraseStar</small></span>
        </div>
        <p class="eyebrow">三步完成设置</p>
        <h1 id="onboarding-title">欢迎来到语学星</h1>
        <p class="lead">{{ progressLabel }}</p>

        <ol class="setup-progress v2-onboard-steps" aria-label="设置进度">
          <li :class="{ 'setup-progress__item--active': stepRank === 0, 'setup-progress__item--done': stepRank > 0 }" :aria-current="stepRank === 0 ? 'step' : undefined">
            <span class="setup-progress__number">1</span>
            <span>确认身份</span>
          </li>
          <li :class="{ 'setup-progress__item--active': stepRank === 1, 'setup-progress__item--done': stepRank > 1 }" :aria-current="stepRank === 1 ? 'step' : undefined">
            <span class="setup-progress__number">2</span>
            <span>必要同意</span>
          </li>
          <li :class="{ 'setup-progress__item--active': stepRank === 2, 'setup-progress__item--done': stepRank > 2 }" :aria-current="stepRank === 2 ? 'step' : undefined">
            <span class="setup-progress__number">3</span>
            <span>学习目标</span>
          </li>
        </ol>
      </header>

      <p v-if="session.adultGate === 'REJECTED'" class="policy-note" role="status">正在打开无权限页。</p>

      <Transition v-else name="setup-step" mode="out-in">
        <form v-if="step === 'gate'" key="gate" class="setup-card v2-onboard-card" @submit.prevent="next">
          <p class="setup-card__kicker">{{ stepLabel }}</p>
          <h2>确认成人身份</h2>
          <p class="setup-card__description">只收集出生年份，用来判断是否已满 18 岁，不需要填写完整生日。</p>
          <p class="policy-note">如果没有通过，仍可前往账号设置、帮助与反馈或退出登录。年份提交后不能在这里修改。</p>
          <label class="field-label" for="adult-birth-year">
            出生年份
            <input id="adult-birth-year" v-model.number="birthYear" type="number" min="1900" :max="birthYearMax" autocomplete="bday-year" required />
          </label>
          <p v-if="consentsAlreadyCurrent" class="policy-note">必要同意已保存，可以继续设置学习目标。</p>
          <div v-else class="consent-list">
            <label class="check"><input v-model="ageConfirmed" type="checkbox" required /> <span>我确认自己已满 18 周岁</span></label>
          </div>
          <p class="policy-note">还没提交的内容离开这一页后不会保留。</p>
          <p v-if="resumeError" class="setup-error" role="alert">{{ resumeError }}</p>
          <p v-if="session.lastError" class="setup-error" role="alert">{{ userFacingError(session.lastError, '身份确认未完成，请重试。本页还没提交的内容，离开后不会保留。') }}</p>
          <div class="setup-actions">
            <button class="button button--primary" type="submit" :disabled="saving || !canContinue">{{ primaryLabel }}</button>
          </div>
        </form>

        <form v-else-if="step === 'consent'" key="consent" class="setup-card v2-onboard-card" @submit.prevent="next">
          <p class="setup-card__kicker">{{ stepLabel }}</p>
          <h2>完成必要同意</h2>
          <p class="setup-card__description">请逐项阅读并勾选。这三项默认都不勾选，也没有全选。</p>
          <div class="consent-list">
            <div v-for="item in requiredConsentItems" :key="item.purpose" class="consent-item" :data-consent-purpose="item.purpose">
              <label class="check">
                <input v-model="consentChecked[item.purpose]" type="checkbox" />
                <span class="consent-copy">
                  <strong>{{ item.label }}</strong>
                  <small>{{ practiceCopy.required }} · {{ consentPublication?.[item.purpose].documentVersion || CONSENT_VERSION_UNREAD }}</small>
                </span>
              </label>
              <details v-if="consentPublication?.[item.purpose].bodyText" class="consent-body">
                <summary>{{ practiceCopy.readDocument }}</summary>
                <p>{{ consentPublication[item.purpose].bodyText }}</p>
              </details>
            </div>
          </div>
          <p v-if="!consentsAlreadyCurrent && !requiredConsentsChecked" class="policy-note">三项都勾选后才能开始学习。不勾选也可以使用账号设置、帮助与反馈，或退出登录。</p>
          <p v-if="!consentsAlreadyCurrent && !consentPublication" class="policy-note">暂时读不到协议版本，请重新读取后再同意。</p>
          <button v-if="!consentsAlreadyCurrent && !consentPublication" class="button button--ghost" type="button" :disabled="saving" @click="loadResume">重新读取版本</button>
          <p class="policy-note">还没提交的内容离开这一页后不会保留。</p>
          <p v-if="resumeError" class="setup-error" role="alert">{{ resumeError }}</p>
          <p v-if="store.lastError" class="setup-error" role="alert">{{ userFacingError(store.lastError, '必要同意尚未保存。本页还没提交的内容，离开后不会保留。') }}</p>
          <p v-if="session.lastError" class="setup-error" role="alert">{{ userFacingError(session.lastError, '登录凭证未能更新，请退出后重新登录。') }}</p>
          <div class="setup-actions">
            <button class="button button--ghost" type="button" :disabled="saving" @click="back">上一步</button>
            <button class="button button--primary" type="submit" :disabled="saving || !canContinue">{{ primaryLabel }}</button>
          </div>
        </form>

        <form v-else key="goal" class="setup-card v2-onboard-card" @submit.prevent="next">
          <p class="setup-card__kicker">{{ stepLabel }}</p>
          <h2>{{ step === 'assessment' ? '目标已保存' : '你想先解决什么？' }}</h2>
          <p class="setup-card__description">{{ step === 'assessment' ? '目标已经保存，可以直接开始定级。' : '选好目标和每天的时长，接着做十道定级题。' }}</p>
          <p v-if="targetUnreadable" class="policy-note" role="status">学习目标暂时读不到，请稍后重新打开这一页。</p>

          <fieldset class="setup-fieldset">
            <legend>学习目标</legend>
            <div class="choice-grid">
              <button v-for="goal in goalOptions" :key="goal.value" class="choice" :class="{ selected: targetGoal === goal.value }" type="button" :aria-pressed="targetGoal === goal.value" :data-goal-code="goal.value" @click="targetGoal = goal.value">
                <strong>{{ goal.label }}</strong>
                <span>{{ goal.description }}</span>
              </button>
            </div>
          </fieldset>

          <fieldset class="setup-fieldset">
            <legend>可选重点 <small>可以稍后补</small></legend>
            <div class="tag-list">
              <button v-for="tag in subTags" :key="tag.value" class="tag" :class="{ selected: selectedTags.includes(tag.value) }" type="button" :aria-pressed="selectedTags.includes(tag.value)" @click="toggleTag(tag.value)">{{ tag.label }}</button>
            </div>
          </fieldset>

          <fieldset class="setup-fieldset">
            <legend>每天愿意投入多久？</legend>
            <div class="quota-list">
              <button v-for="item in quotaOptions" :key="item" class="quota" :class="{ selected: quota === item }" type="button" :aria-pressed="quota === item" @click="quota = item">{{ item }} 分钟</button>
            </div>
          </fieldset>

          <p class="policy-note">可选重点目前只用于本页，不会保存。</p>
          <p v-if="store.lastError" class="setup-error" role="alert">{{ userFacingError(store.lastError, '学习目标尚未保存。本页还没提交的内容，离开后不会保留。') }}</p>
          <div class="setup-actions">
            <button v-if="step === 'goal'" class="button button--ghost" type="button" :disabled="saving" @click="back">上一步</button>
            <button v-if="targetDirty" class="button button--secondary" type="button" :disabled="saving || !targetGoal" @click="saveEdits">{{ saving ? '正在保存…' : '保存修改' }}</button>
            <button class="button button--primary" type="submit" :data-primary-action="step === 'assessment' ? 'assessment' : 'save-target'" :disabled="saving || !canContinue || store.onboardingStatus === 'loading'">{{ primaryLabel }}</button>
          </div>
        </form>
      </Transition>

      <button class="setup-cancel v2-onboard-cancel" type="button" :disabled="saving" @click="cancel">退出登录</button>
    </section>
  </main>
</template>

<style scoped>
.public-page--setup { align-items: start; padding: clamp(24px, 6vw, 72px) 24px; }
.onboarding-flow { width: min(760px, 100%); }
.onboarding-flow__header { padding: 8px 4px 28px; }
.onboarding-flow__header h1 { margin: 22px 0 10px; font-size: clamp(32px, 5vw, 48px); letter-spacing: -.04em; }
.onboarding-flow__header .lead { max-width: 620px; margin: 0; }
.setup-progress { display: flex; gap: 12px; margin: 28px 0 0; padding: 0; list-style: none; }
.setup-progress li { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; padding: 12px 14px; border: 1px solid var(--yx-color-border); border-radius: 14px; color: var(--yx-color-text-tertiary); background: color-mix(in srgb,var(--yx-color-surface-card) 66%, transparent); font-size: 13px; font-weight: 600; }
.setup-progress li + li { opacity: .72; }
.setup-progress li.setup-progress__item--active, .setup-progress li.setup-progress__item--done { border-color: var(--yx-color-brand-primary); color: var(--yx-color-brand-primary); background: var(--yx-color-brand-primary-soft); opacity: 1; }
.setup-progress__number { display: inline-grid; width: 26px; height: 26px; flex: 0 0 auto; place-items: center; border-radius: 50%; color: var(--yx-color-text-secondary); background: var(--yx-color-surface-page); font-size: 12px; }
.setup-progress__item--active .setup-progress__number, .setup-progress__item--done .setup-progress__number { color: var(--yx-color-on-brand); background: var(--yx-color-brand-primary); }
.setup-card { padding: clamp(24px, 5vw, 40px); border: 1px solid var(--yx-color-border); border-radius: 24px; background: var(--yx-color-surface-card); box-shadow: var(--yx-shadow-card); }
.setup-card__kicker { margin: 0; color: var(--yx-color-brand-primary); font-size: 12px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
.setup-card h2 { margin: 10px 0 8px; font-size: clamp(24px, 4vw, 32px); letter-spacing: -.03em; }
.setup-card__description { margin: 0; color: var(--yx-color-text-secondary); line-height: 1.7; }
.field-label { display: grid; gap: 9px; margin: 28px 0 20px; color: var(--yx-color-text-primary); font-size: 14px; font-weight: 700; }
.field-label input { width: min(220px, 100%); min-height: 46px; padding: 0 13px; border: 1px solid var(--yx-color-border); border-radius: 12px; color: var(--yx-color-text-primary); background: var(--yx-color-surface-page); font-size: 16px; }
.consent-list { display: grid; gap: 12px; }
.check { display: flex; align-items: flex-start; gap: 10px; color: var(--yx-color-text-secondary); line-height: 1.6; }
.check input { width: 17px; height: 17px; flex: 0 0 auto; margin-top: 3px; accent-color: var(--yx-color-brand-primary); }
.consent-copy { display: grid; gap: 2px; }
.consent-copy small { color: var(--yx-color-text-tertiary); font-size: 12px; font-weight: 600; }
.consent-item { display: grid; gap: 6px; }
.consent-body { margin-left: 27px; }
.consent-body summary { min-height: 32px; color: var(--v2-brand); cursor: pointer; }
.consent-body p { max-height: 40vh; margin: 0; overflow-y: auto; color: var(--v2-ink); line-height: 1.7; white-space: pre-wrap; }
.policy-note { margin: 20px 0 0; color: var(--yx-color-text-tertiary); font-size: 13px; line-height: 1.7; }
.setup-fieldset { min-width: 0; margin: 26px 0 0; padding: 0; border: 0; }
.setup-fieldset legend { margin-bottom: 12px; color: var(--yx-color-text-primary); font-size: 14px; font-weight: 700; }
.setup-fieldset legend small { color: var(--yx-color-text-tertiary); font-size: 12px; font-weight: 500; }
.choice-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.choice, .tag, .quota { border: 1px solid var(--yx-color-border); border-radius: 12px; color: var(--yx-color-text-primary); background: var(--yx-color-surface-card); text-align: left; transition: border-color 160ms ease, background-color 160ms ease, transform 160ms ease; }
.choice:hover, .tag:hover, .quota:hover { transform: translateY(-1px); border-color: var(--yx-color-brand-primary); }
.choice { display: grid; gap: 6px; min-height: 92px; padding: 16px; }
.choice span { color: var(--yx-color-text-secondary); font-size: 13px; line-height: 1.5; }
.choice.selected span { color: var(--yx-color-text-primary); }
.tag-list, .quota-list { display: flex; flex-wrap: wrap; gap: 10px; }
.tag, .quota { padding: 10px 14px; }
.selected { border-color: var(--yx-color-brand-primary); color: var(--yx-color-brand-primary); background: var(--yx-color-brand-primary-soft); }
.setup-error { margin: 18px 0 0; color: var(--yx-color-danger); font-size: 14px; line-height: 1.6; }
.setup-actions { display: flex; justify-content: flex-end; gap: 12px; margin-top: 30px; }
.setup-actions .button--primary { min-width: 176px; }
.setup-cancel { display: block; margin: 18px auto 0; padding: var(--v2-space-3); border: 0; color: var(--yx-color-text-secondary); background: transparent; font-size: 13px; }
.setup-cancel:hover { color: var(--yx-color-danger); }
.setup-step-enter-active, .setup-step-leave-active { transition: opacity 180ms ease, transform 180ms ease; }
.setup-step-enter-from { opacity: 0; transform: translateX(12px); }
.setup-step-leave-to { opacity: 0; transform: translateX(-12px); }
@media (max-width: 640px) {
  .public-page--setup { padding: 16px; }
  .onboarding-flow__header { padding-top: 4px; }
  .setup-progress { gap: 8px; }
  .setup-progress li { padding: 10px; font-size: 12px; }
  .setup-progress__number { width: 23px; height: 23px; }
  .choice-grid { grid-template-columns: 1fr; }
  .setup-actions { display: grid; grid-template-columns: 1fr; }
  .setup-actions .button--primary { min-width: 0; }
  .setup-actions .button--ghost { order: 2; }
}
@media (prefers-reduced-motion: reduce) {
  .setup-step-enter-active, .setup-step-leave-active { transition-duration: .01ms; }
}
</style>

<style>
.public-page.v2-onboard { background: var(--v2-bg); color: var(--v2-ink); font-family: var(--v2-font); min-height: 100dvh; padding: 40px 46px; }
.public-page.v2-onboard .v2-onboard-flow { display: grid; grid-template-columns: minmax(280px, 380px) minmax(0, 640px); grid-template-areas: "aside card" "aside cancel"; gap: 20px 40px; justify-content: center; align-items: start; max-width: 1120px; margin: 0 auto; }
.public-page.v2-onboard .v2-onboard-flow > * { grid-column: 2; }
.public-page.v2-onboard .v2-onboard-aside { grid-area: aside; grid-column: 1; position: sticky; top: 40px; padding: 32px; background: var(--v2-grad-soft); border: 1px solid var(--v2-line); border-radius: 24px; }
.public-page.v2-onboard .v2-onboard-aside .brand { color: var(--v2-ink); }
.public-page.v2-onboard .brand > .setup-wordmark { display: block; line-height: 1.25; }
.setup-wordmark small { display: block; font-size: 12px; font-weight: 550; letter-spacing: normal; }
.public-page.v2-onboard .v2-onboard-aside h1 { font-size: 30px; letter-spacing: -1px; margin: 10px 0 6px; color: var(--v2-ink); }
.public-page.v2-onboard .v2-onboard-aside .eyebrow { color: var(--v2-brand); font-weight: 700; font-size: 12px; }
.public-page.v2-onboard .v2-onboard-aside .lead { color: var(--v2-mut); }
.public-page.v2-onboard .v2-onboard-steps { display: grid; gap: 10px; margin: 24px 0 0; padding: 0; list-style: none; }
.public-page.v2-onboard .v2-onboard-steps li { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: var(--v2-radius-md); color: var(--v2-mut); background: transparent; }
.public-page.v2-onboard .v2-onboard-steps .setup-progress__number { width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; border: 1px solid var(--v2-line); background: var(--v2-card); font-size: 12px; font-weight: 700; }
.public-page.v2-onboard .v2-onboard-steps .setup-progress__item--active { background: var(--v2-card); color: var(--v2-brand); font-weight: 700; box-shadow: var(--v2-shadow); }
.public-page.v2-onboard .v2-onboard-steps .setup-progress__item--active .setup-progress__number { background: var(--v2-brand); color: var(--v2-inverse); border-color: var(--v2-brand); }
.public-page.v2-onboard .v2-onboard-steps .setup-progress__item--done .setup-progress__number { background: var(--v2-ok-soft); color: var(--v2-ok); border-color: transparent; }
.public-page.v2-onboard .v2-onboard-card { grid-area: card; padding: 32px; background: var(--v2-card); border: 1px solid var(--v2-line); border-radius: var(--v2-radius-lg); box-shadow: var(--v2-shadow); }
.public-page.v2-onboard .v2-onboard-card h2 { font-size: 24px; letter-spacing: -.6px; }
.public-page.v2-onboard .v2-onboard-card .setup-card__kicker { color: var(--v2-brand); font-weight: 700; font-size: 12px; }
.public-page.v2-onboard .v2-onboard-card .policy-note { background: var(--v2-surface); border-radius: var(--v2-radius-md); padding: 10px 12px; color: var(--v2-mut); font-size: 12px; }
.public-page.v2-onboard .v2-onboard-card .choice, .public-page.v2-onboard .v2-onboard-card .quota, .public-page.v2-onboard .v2-onboard-card .tag { border: 1px solid var(--v2-line); border-radius: var(--v2-radius-md); background: var(--v2-card); color: var(--v2-ink); transition: border-color var(--v2-motion-fast); }
.public-page.v2-onboard .v2-onboard-card :is(.choice, .quota, .tag).selected { border-color: var(--v2-brand); background: var(--v2-soft); color: var(--v2-brand); }
.public-page.v2-onboard .v2-onboard-card .button--primary { background: var(--v2-brand); color: var(--v2-inverse); border-radius: var(--v2-radius-md); }
.public-page.v2-onboard .v2-onboard-cancel { grid-area: cancel; justify-self: start; color: var(--v2-mut); background: transparent; border: 0; }
.public-page.v2-onboard .setup-error { color: var(--v2-danger, #b42318); background: color-mix(in srgb, var(--v2-danger, #b42318) 8%, transparent); border: 1px solid color-mix(in srgb, var(--v2-danger, #b42318) 25%, transparent); border-radius: var(--v2-radius-md); padding: 10px 12px; margin-top: 16px; }
@media (max-width: 900px) { .public-page.v2-onboard { padding: 20px 16px; } .public-page.v2-onboard .v2-onboard-flow { grid-template-columns: 1fr; grid-template-areas: "aside" "card" "cancel"; } .public-page.v2-onboard .v2-onboard-flow > *, .public-page.v2-onboard .v2-onboard-aside { grid-column: 1; position: static; } }
</style>
