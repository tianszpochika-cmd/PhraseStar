import { setMobileApiErrorHandler } from '../api/client'
import { safeMobileReturnTo } from './gateway-auth'
import { selectOnboardingResumeStep } from '../domain/onboarding-resume'
import { notOpenPagePath } from '../domain/first-release'
import { mobileT } from '../platform/experience'
import { getUniRuntime, openUniPage, type UniRuntime } from '../platform/uni-runtime'
import { pinia } from '../stores/pinia'
import { useLearnerContentStore } from '../stores/learner-content'
import { useSessionStore } from '../stores/session'

const LOGIN_PATH = '/pages/login/login'
const FORBIDDEN_PATH = '/pages/forbidden/forbidden'
const ONBOARDING_PATH = '/pages/onboarding/onboarding'
const HOME_PATH = '/pages/home/home'
const SETTINGS_PATH = '/pages/settings/settings'

const PUBLIC_PATHS = new Set([LOGIN_PATH, FORBIDDEN_PATH, '/pages/register/register', '/pages/reset-password/reset-password', '/pages/report-share/report-share'])
const AUTH_ONLY_PATHS = new Set([
  ONBOARDING_PATH,
  '/pages/devices/devices',
  SETTINGS_PATH,
  '/pages/profile/profile',
  '/pages/support/support',
  '/pages/b6-platform/b6-platform',
])

type RouteOptions = { url?: string; delta?: number }

function runtime(): UniRuntime { return getUniRuntime() }

export function normalizeMobilePagePath(value: unknown, fallback = HOME_PATH): string {
  if (typeof value !== 'string' || !value.trim()) return fallback
  const raw = value.trim().replace(/^https?:\/\/[^/]+/i, '')
  const path = raw.split(/[?#]/, 1)[0] || fallback
  if (path === '/') return fallback
  return path.startsWith('/') ? path : `/${path}`
}

/** The H5 router shows nothing for an address it does not know, so send such an address to Home. */
export function homeWhenUnknown(hash: string, routes: ReadonlyArray<{ path: string; alias?: string }>): string | null {
  const path = normalizeMobilePagePath(hash.replace(/^#/, ''), '/')
  return path === '/' || !routes.length || routes.some(route => route.path === path || route.alias === path) ? null : '#/'
}

export function currentMobilePagePath(fallback = HOME_PATH): string {
  if (typeof window !== 'undefined' && window.location) {
    const hashPath = normalizeMobilePagePath(window.location.hash.replace(/^#/, ''), '')
    if (hashPath) return hashPath
  }
  const getPages = (globalThis as typeof globalThis & { getCurrentPages?: () => Array<{ route?: string }> }).getCurrentPages
  const pages = getPages?.() ?? []
  return normalizeMobilePagePath(pages.at(-1)?.route, fallback)
}

export function isMobilePublicPath(path: unknown): boolean { return PUBLIC_PATHS.has(normalizeMobilePagePath(path)) }
export function isMobileProtectedPath(path: unknown): boolean { return !isMobilePublicPath(path) }
export function isMobileLearningPath(path: unknown): boolean {
  const normalized = normalizeMobilePagePath(path)
  return isMobileProtectedPath(normalized) && !AUTH_ONLY_PATHS.has(normalized)
}

function loginUrl(returnTo: string): string { return `${LOGIN_PATH}?returnTo=${encodeURIComponent(safeMobileReturnTo(returnTo))}` }

type AuthNavigation = { target: string; finished?: Promise<unknown> }
let pendingAuthNavigation: AuthNavigation | null = null

function relaunchOrNavigate(target: string): void {
  if (pendingAuthNavigation?.target === target) return
  const attempt: AuthNavigation = { target }
  pendingAuthNavigation = attempt
  let navigation: void | Promise<unknown>
  try {
    const app = runtime()
    navigation = app.reLaunch ? app.reLaunch({ url: target }) : app.navigateTo({ url: target })
  } catch (error) {
    if (pendingAuthNavigation === attempt) pendingAuthNavigation = null
    throw error
  }
  attempt.finished = Promise.resolve(navigation).catch(() => {
    // The app bootstrap and the page hook can both request the public route.
    // If one navigation loses that race, keep the intended destination.
    if (pendingAuthNavigation === attempt && typeof window !== 'undefined' && currentMobilePagePath() !== normalizeMobilePagePath(target)) {
      window.location.hash = `#${target}`
    }
  }).finally(() => {
    if (pendingAuthNavigation === attempt) pendingAuthNavigation = null
  })
}

function showLogin(returnTo: string): void {
  const session = useSessionStore(pinia)
  const safe = safeMobileReturnTo(returnTo)
  session.setReturnTo(safe)
  if (currentMobilePagePath() === LOGIN_PATH) return
  relaunchOrNavigate(loginUrl(safe))
}

function showOnboarding(returnTo: string): void {
  const session = useSessionStore(pinia)
  session.setReturnTo(safeMobileReturnTo(returnTo))
  if (currentMobilePagePath() === ONBOARDING_PATH) return
  relaunchOrNavigate(ONBOARDING_PATH)
}

/** An account waiting for deletion can be cancelled, exported and supported, and nothing else. */
const PENDING_DELETION_PATHS = new Set([SETTINGS_PATH, FORBIDDEN_PATH, '/pages/support/support', '/pages/devices/devices'])
function deletionAwayFromAccount(target: string): boolean {
  const session = useSessionStore(pinia)
  return session.isAuthenticated && session.deletionPending === true && !PENDING_DELETION_PATHS.has(normalizeMobilePagePath(target))
}

function rejectedAwayFromAccount(target: string): boolean {
  const session = useSessionStore(pinia)
  if (session.adultGate !== 'REJECTED') return false
  const normalized = normalizeMobilePagePath(target)
  return normalized === ONBOARDING_PATH || isMobileLearningPath(normalized)
}

function consentWithdrawnAwayFromAccount(target: string): boolean {
  const session = useSessionStore(pinia)
  if (session.learningConsentWithdrawn !== true) return false
  const normalized = normalizeMobilePagePath(target)
  return normalized === ONBOARDING_PATH || isMobileLearningPath(normalized)
}

async function redirectIfResumeBlocksLearning(target: string): Promise<boolean> {
  if (!isMobileLearningPath(target)) return false
  const session = useSessionStore(pinia)
  if (session.adultGate !== 'PASSED' || !session.isLearningReady) return false
  const content = useLearnerContentStore(pinia)
  if (typeof content.loadOnboardingResume !== 'function') return false
  try {
    const facts = await content.loadOnboardingResume()
    const step = selectOnboardingResumeStep(facts)
    if (step === 'rejected') {
      openUniPage(FORBIDDEN_PATH)
      return true
    }
    if (step === 'gate' || step === 'consent' || (step === 'goal' && facts.target.readable && !facts.target.saved)) {
      showOnboarding(target)
      return true
    }
    return false
  } catch {
    return false
  }
}

async function hydrateContentLocale(): Promise<boolean> {
  const session = useSessionStore(pinia)
  if (!session.isLearningReady) return false
  const identity = session.getMobileApiIdentity()
  if (!identity) return false
  const content = useLearnerContentStore(pinia)
  // The settings page deliberately performs a fresh GET whenever it opens.
  // Other learning routes reuse the current identity's verified preference.
  if (content.accountStatus === 'ready') {
    const current = session.getMobileApiIdentity()
    return Boolean(current && current.subject === identity.subject && current.revision === identity.revision)
  }
  await content.loadAccount()
  const current = session.getMobileApiIdentity()
  return Boolean(current && current.subject === identity.subject && current.revision === identity.revision)
}

/** Continue from the account-password login without making the navigation guard flash. */
export async function continueAfterLogin(returnTo: string): Promise<void> {
  const session = useSessionStore(pinia)
  const safe = safeMobileReturnTo(returnTo)
  if (rejectedAwayFromAccount(safe)) {
    openUniPage(FORBIDDEN_PATH)
    return
  }
  if (deletionAwayFromAccount(safe)) { openUniPage(SETTINGS_PATH); return }
  if (isMobileLearningPath(safe) && !session.isLearningReady) {
    showOnboarding(safe)
    return
  }
  if (isMobileLearningPath(safe) && await redirectIfResumeBlocksLearning(safe)) return
  if (isMobileLearningPath(safe) && !await hydrateContentLocale()) return
  openUniPage(safe)
}

let redirectPromise: Promise<void> | null = null

async function resolveBlockedNavigation(target: string): Promise<void> {
  if (redirectPromise) return redirectPromise
  redirectPromise = (async () => {
    const session = useSessionStore(pinia)
    try { await session.restore() } catch { /* the session store closes the gate on restore failure */ }
    if (consentWithdrawnAwayFromAccount(target)) {
      openUniPage(FORBIDDEN_PATH)
      return
    }
    if (!session.isAuthenticated) { showLogin(target); return }
    if (rejectedAwayFromAccount(target)) {
      openUniPage(FORBIDDEN_PATH)
      return
    }
    if (deletionAwayFromAccount(target)) { openUniPage(SETTINGS_PATH); return }
    if (await revalidateMobileAccess(target)) openUniPage(target)
  })().finally(() => { redirectPromise = null })
  return redirectPromise
}

function interceptNavigation(options: RouteOptions): false | RouteOptions {
  const target = normalizeMobilePagePath(options.url)
  if (!isMobileProtectedPath(target)) return options
  const session = useSessionStore(pinia)
  if (consentWithdrawnAwayFromAccount(target)) {
    void resolveBlockedNavigation(target)
    return false
  }
  if (session.isAuthenticated && (rejectedAwayFromAccount(target) || deletionAwayFromAccount(target))) {
    void resolveBlockedNavigation(target)
    return false
  }
  if (session.isAuthenticated && (!isMobileLearningPath(target) || session.isLearningReady)) {
    const notOpen = notOpenPagePath(target)
    if (!notOpen) return options
    void openUniPage(notOpen)
    return false
  }
  void resolveBlockedNavigation(target)
  return false
}

let gateTail: Promise<void> = Promise.resolve()
const pendingGateChecks = new Map<string, Promise<boolean>>()

function installHashRevalidation(): void {
  if (typeof window === 'undefined') return
  const holder = window as Window & { __yxHashGateInstalled?: boolean }
  if (holder.__yxHashGateInstalled) return
  holder.__yxHashGateInstalled = true
  window.addEventListener('hashchange', () => {
    void revalidateMobileAccess(currentMobilePagePath())
  })
}

function sendForbidden(): void {
  if (currentMobilePagePath() === FORBIDDEN_PATH) return
  openUniPage(FORBIDDEN_PATH)
}

async function revalidateProtected(normalized: string): Promise<boolean> {
  const session = useSessionStore(pinia)
  try { await session.restore() } catch { /* restore has already closed the session */ }
  if (!session.isAuthenticated) {
    if (consentWithdrawnAwayFromAccount(normalized)) {
      sendForbidden()
      return false
    }
    showLogin(normalized)
    return false
  }
  const wasReady = session.isLearningReady === true
  let gateUnavailable = false
  if (typeof session.refreshGateFromServer === 'function') {
    try { await session.refreshGateFromServer(false) } catch { gateUnavailable = true }
  }
  if (rejectedAwayFromAccount(normalized)) {
    sendForbidden()
    return false
  }
  if (deletionAwayFromAccount(normalized)) {
    relaunchOrNavigate(SETTINGS_PATH)
    return false
  }
  const withdrawn = session.learningConsentWithdrawn === true
  if (!isMobileLearningPath(normalized) && normalized !== ONBOARDING_PATH) return true
  if (withdrawn) {
    sendForbidden()
    return false
  }
  if (gateUnavailable) {
    if (currentMobilePagePath() === normalized) {
      runtime().showToast({ title: mobileT('accessCheckUnavailable'), icon: 'none' })
    }
    return false
  }
  let resumeStep: ReturnType<typeof selectOnboardingResumeStep> | null = null
  let targetSavedGap = false
  const content = useLearnerContentStore(pinia)
  if (typeof content.loadOnboardingResume === 'function') {
    try {
      // An established learner can reuse recent owner facts across consecutive
      // routes. The onboarding flow still reads immediately after each write.
      const facts = await content.loadOnboardingResume(!wasReady || normalized === ONBOARDING_PATH, 10_000)
      resumeStep = selectOnboardingResumeStep(facts)
      targetSavedGap = facts.target.readable && !facts.target.saved
    } catch { resumeStep = null }
  }
  if (resumeStep === 'rejected') {
    sendForbidden()
    return false
  }
  const consentIncomplete = resumeStep === 'gate' || resumeStep === 'consent'
  if (wasReady && consentIncomplete) {
    sendForbidden()
    return false
  }
  if (!session.isLearningReady || consentIncomplete || (resumeStep === 'goal' && targetSavedGap)) {
    showOnboarding(normalized)
    return false
  }
  if (isMobileLearningPath(normalized) && !await hydrateContentLocale()) {
    if (!session.isAuthenticated) showLogin(normalized)
    return false
  }
  const notOpen = notOpenPagePath(normalized)
  if (notOpen) {
    // A typed address or an old bookmark. Replace it so that Back does not return here.
    if (currentMobilePagePath() === normalized) relaunchOrNavigate(notOpen)
    return false
  }
  return true
}

/** Check the current adult gate and consent on protected navigation, including hash changes. */
export async function revalidateMobileAccess(target: string): Promise<boolean> {
  const normalized = normalizeMobilePagePath(target)
  if (!isMobileProtectedPath(normalized)) return true
  const session = useSessionStore(pinia)
  const key = `${session.identityRevision}:${normalized}`
  const pending = pendingGateChecks.get(key)
  if (pending) return pending
  const run = gateTail.then(() => revalidateProtected(normalized)).finally(() => {
    pendingGateChecks.delete(key)
  })
  pendingGateChecks.set(key, run)
  gateTail = run.then(() => undefined, () => undefined)
  return run
}

export function installMobileNavigationGuard(): void {
  const app = runtime()
  setMobileApiErrorHandler((status, details) => handleMobileApiError(status, details))
  installHashRevalidation()
  if (app.addInterceptor) {
    for (const method of ['navigateTo', 'redirectTo', 'switchTab', 'reLaunch']) {
      app.addInterceptor(method, { invoke: (options) => interceptNavigation(options) })
    }
  }
}

export async function bootstrapMobileAuth(initialPath: unknown): Promise<void> {
  const target = normalizeMobilePagePath(initialPath)
  const session = useSessionStore(pinia)
  try { await session.restore() } catch { /* restore has already cleared the local session */ }
  if (!isMobileProtectedPath(target)) return
  if (consentWithdrawnAwayFromAccount(target)) { openUniPage(FORBIDDEN_PATH); return }
  if (!session.isAuthenticated) { showLogin(target); return }
  if (rejectedAwayFromAccount(target)) { openUniPage(FORBIDDEN_PATH); return }
  if (deletionAwayFromAccount(target)) { openUniPage(SETTINGS_PATH); return }
  if (isMobileLearningPath(target) && !session.isLearningReady) { showOnboarding(target); return }
  if (isMobileLearningPath(target) && await redirectIfResumeBlocksLearning(target)) return
  if (isMobileLearningPath(target) && !await hydrateContentLocale()) return
}

/** Page-level fallback for direct deep links and first render on runtimes without route interception. */
export async function ensureMobilePageAccess(target: string): Promise<boolean> {
  const allowed = await revalidateMobileAccess(target)
  // The home page checks its location to offer a retry when navigation failed.
  // Wait for its login redirect outside gateTail so other routes stay responsive.
  const pending = pendingAuthNavigation
  if (!allowed && pending?.target === loginUrl(normalizeMobilePagePath(target))) {
    await pending.finished
  }
  return allowed
}

function decisionCode(details: unknown): string | null {
  if (typeof details !== 'object' || details === null) return null
  const envelope = (details as { error?: unknown }).error
  const source = typeof envelope === 'object' && envelope !== null ? envelope : details
  const code = (source as Record<string, unknown>).code
  return typeof code === 'string' ? code.trim() : null
}

export function handleMobileApiError(status: 401 | 403, details?: unknown): void {
  const session = useSessionStore(pinia)
  const current = currentMobilePagePath()
  if (status === 401) {
    const withdrawn = session.learningConsentWithdrawn === true
    session.clear()
    if (withdrawn || consentWithdrawnAwayFromAccount(current)) {
      sendForbidden()
      return
    }
    if (isMobileProtectedPath(current)) showLogin(current)
    return
  }
  // Learning calls are refused while an account waits for deletion. The settings page explains it.
  if (session.deletionPending === true) return
  // The onboarding page owns its permission and consent errors. A global
  // redirect here strands a new account before the required consents exist.
  if (current === ONBOARDING_PATH) return
  // A new adult account can read IAM but cannot read learner facts until the
  // onboarding consents have been recorded and its access token has rotated.
  // A withdrawn adult already had that consent; the same 403 stays on the
  // no-permission page instead of starting onboarding again.
  if (decisionCode(details) === 'CONSENT_REQUIRED') {
    if (session.learningConsentWithdrawn === true) {
      sendForbidden()
      return
    }
    showOnboarding(current)
    return
  }
  if (current === FORBIDDEN_PATH) return
  session.setReturnTo(safeMobileReturnTo(current))
  relaunchOrNavigate(`${FORBIDDEN_PATH}?returnTo=${encodeURIComponent(safeMobileReturnTo(current))}`)
}

export { FORBIDDEN_PATH, HOME_PATH, LOGIN_PATH, ONBOARDING_PATH }
