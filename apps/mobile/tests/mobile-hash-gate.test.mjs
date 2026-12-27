import { firstRelease } from './helpers/first-release.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const appRoot = path.resolve(import.meta.dirname, '..')

function load(relativePath, modules) {
  const source = fs.readFileSync(path.join(appRoot, relativePath), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled)((name) => {
    if (!(name in modules)) throw new Error(`Unexpected import ${name} in ${relativePath}`)
    return modules[name]
  }, module, module.exports)
  return module.exports
}

function harness(session, content, launch = () => Promise.resolve()) {
  const opened = []
  const relaunched = []
  const listeners = {}
  const handlers = []
  const notices = []
  globalThis.window = {
    location: { hash: '#/pages/settings/settings' },
    addEventListener(type, fn) { listeners[type] = fn },
  }
  const navigation = load('src/auth/navigation.ts', {
    '../api/client': { setMobileApiErrorHandler(handler) { handlers.push(handler) } },
    './gateway-auth': { safeMobileReturnTo: (value) => value },
    '../platform/experience': { mobileT: (key) => key },
    '../platform/uni-runtime': {
      getUniRuntime: () => ({
        reLaunch(options) { relaunched.push(options.url); return launch(options.url) },
        navigateTo(options) { relaunched.push(options.url); return Promise.resolve() },
        addInterceptor() {},
        showToast(options) { notices.push(options.title) },
      }),
      openUniPage: (path) => opened.push(path),
    },
    '../stores/pinia': { pinia: {} },
    '../stores/learner-content': { useLearnerContentStore: () => content },
    '../stores/session': { useSessionStore: () => session },
    '../domain/first-release': firstRelease,
    '../domain/onboarding-resume': load('src/domain/onboarding-resume.ts', {}),
  })
  return { navigation, opened, relaunched, listeners, handlers, notices }
}

const incomplete = {
  adultGate: 'PASSED',
  consent: { readable: true, accepted: false, unsatisfiedPurposes: ['ADULT_LEARNING_ELIGIBILITY'] },
  target: { readable: false, saved: false, goal: null, quota: null },
}

function session(extra) {
  return {
    isAuthenticated: true,
    isLearningReady: false,
    adultGate: 'PASSED',
    learningConsentWithdrawn: false,
    restore: async () => {},
    setReturnTo() {},
    refreshGateFromServer: async () => {},
    ...extra,
  }
}

test('guest home and bootstrap share one login redirect and page access waits for its completion', async () => {
  let complete
  const waiting = new Promise(resolve => { complete = resolve })
  const { navigation, relaunched } = harness(session({ isAuthenticated: false }), {}, () => waiting)
  window.location.hash = '#/'
  const home = '/pages/home/home'
  const login = '/pages/login/login?returnTo=%2Fpages%2Fhome%2Fhome'
  await navigation.bootstrapMobileAuth(home)
  const results = []
  const checked = navigation.ensureMobilePageAccess(home).then(allowed => results.push([allowed, navigation.currentMobilePagePath()]))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(relaunched, [login])
  assert.deepEqual(results, [], 'home must not report a failed redirect while the login page is loading')
  assert.equal(await navigation.ensureMobilePageAccess('/pages/login/login'), true)
  window.location.hash = '#' + login
  complete()
  await checked
  assert.deepEqual(results, [[false, '/pages/login/login']])
})

test('rejected guest redirect uses the hash fallback before reporting access denied', async () => {
  const { navigation } = harness(session({ isAuthenticated: false }), {}, () => Promise.reject(new Error('route unavailable')))
  window.location.hash = '#/'
  assert.equal(await navigation.ensureMobilePageAccess('/pages/home/home'), false)
  assert.equal(navigation.currentMobilePagePath(), '/pages/login/login')
})

test('failed login navigation remains observable and allows the next explicit retry', async () => {
  let failed = true
  const { navigation, relaunched } = harness(session({ isAuthenticated: false }), {}, url => {
    if (failed) throw new Error('runtime unavailable')
    window.location.hash = '#' + url
  })
  window.location.hash = '#/'
  await assert.rejects(navigation.ensureMobilePageAccess('/pages/home/home'), /runtime unavailable/)
  assert.equal(navigation.currentMobilePagePath(), '/pages/home/home')
  failed = false
  assert.equal(await navigation.ensureMobilePageAccess('/pages/home/home'), false)
  assert.equal(navigation.currentMobilePagePath(), '/pages/login/login')
  assert.equal(relaunched.length, 2)
})

test('a hash change after consent withdrawal opens the forbidden page without a reload', async () => {
  const refreshed = []
  const { navigation, opened, relaunched, listeners } = harness(session({
    learningConsentWithdrawn: true,
    refreshGateFromServer: async () => { refreshed.push('permissions') },
  }), { loadOnboardingResume: async () => incomplete })
  navigation.installMobileNavigationGuard()
  assert.equal(typeof listeners.hashchange, 'function')
  assert.equal(await navigation.revalidateMobileAccess('/pages/settings/settings'), true)
  window.location.hash = '#/pages/home/home'
  listeners.hashchange()
  for (let attempt = 0; attempt < 20 && opened.length === 0; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.deepEqual(refreshed, ['permissions', 'permissions'])
  assert.deepEqual(opened, ['/pages/forbidden/forbidden'])
  assert.deepEqual(relaunched, [])
})

test('a rejected minor stays on the forbidden page when only the hash changes', async () => {
  const { navigation, opened, relaunched } = harness(session({ adultGate: 'REJECTED' }), {
    loadOnboardingResume: async () => ({ ...incomplete, adultGate: 'REJECTED' }),
  })
  window.location.hash = '#/pages/home/home'
  assert.equal(await navigation.revalidateMobileAccess('/pages/home/home'), false)
  assert.deepEqual(opened, ['/pages/forbidden/forbidden'])
  assert.deepEqual(relaunched, [])
})

test('a revoked session after consent withdrawal stays on the forbidden page', async () => {
  const state = session({ learningConsentWithdrawn: true, clear() { state.learningConsentWithdrawn = true } })
  const { navigation, opened, relaunched, handlers } = harness(state, { loadOnboardingResume: async () => incomplete })
  navigation.installMobileNavigationGuard()
  window.location.hash = '#/pages/home/home'
  handlers[0](401, { error: { code: 'UNAUTHORIZED' } })
  assert.equal(state.learningConsentWithdrawn, true)
  handlers[0](403, { error: { code: 'CONSENT_REQUIRED' } })
  assert.deepEqual(opened, ['/pages/forbidden/forbidden', '/pages/forbidden/forbidden'])
  assert.deepEqual(relaunched, [])
})

test('a new adult who never consented is sent to onboarding, not the forbidden page', async () => {
  const { navigation, opened, relaunched } = harness(session(), {
    loadOnboardingResume: async () => incomplete,
  })
  window.location.hash = '#/pages/home/home'
  assert.equal(await navigation.revalidateMobileAccess('/pages/home/home'), false)
  assert.deepEqual(opened, [])
  assert.equal(relaunched[0].startsWith('/pages/onboarding/onboarding'), true)
})

test('same-route checks share one request and a temporary outage leaves the current route in place', async () => {
  let requests = 0
  let resumeReads = 0
  const state = session({
    isLearningReady: true,
    identityRevision: 3,
    getMobileApiIdentity: () => ({ subject: 'learner', revision: 3 }),
    async refreshGateFromServer() {
      requests += 1
      state.isLearningReady = requests > 1
      if (!state.isLearningReady) throw new Error('HTTP 429')
    },
  })
  const { navigation, notices, relaunched, opened } = harness(state, {
    accountStatus: 'ready',
    async loadOnboardingResume() {
      resumeReads += 1
      return {
        adultGate: 'PASSED',
        adultLearningAccess: 'ELIGIBLE',
        consent: { readable: true, accepted: true, unsatisfiedPurposes: [] },
        target: { readable: true, saved: true, goal: 'ZERO_BASIS', quota: 15 },
      }
    },
  })
  const route = '/pages/home/home'
  window.location.hash = `#${route}`
  assert.deepEqual(await Promise.all([navigation.revalidateMobileAccess(route), navigation.ensureMobilePageAccess(route)]), [false, false])
  assert.equal(requests, 1)
  assert.equal(resumeReads, 0)
  assert.deepEqual(notices, ['accessCheckUnavailable'])
  assert.deepEqual(relaunched, [])
  assert.deepEqual(opened, [])
  assert.equal(await navigation.revalidateMobileAccess(route), true)
  assert.equal(requests, 2)
  assert.equal(resumeReads, 1)
})

test('a typed address of a held-back feature is replaced by its notice', async () => {
  const done = { adultGate: 'PASSED', adultLearningAccess: 'ELIGIBLE', consent: { readable: true, accepted: true, unsatisfiedPurposes: [] }, target: { readable: true, saved: true, goal: 'ZERO_BASIS', quota: 15 } }
  const identity = { subject: 'learner-1', revision: 1 }
  const ready = session({ isLearningReady: true, identityRevision: 1, getMobileApiIdentity: () => identity })
  const { navigation, relaunched } = harness(ready, { loadOnboardingResume: async () => done, accountStatus: 'ready' })
  window.location.hash = '#/pages/b4-games/b4-games'
  assert.equal(await navigation.ensureMobilePageAccess('/pages/b4-games/b4-games'), false)
  assert.deepEqual(relaunched, ['/pages/not-open/not-open?feature=games'])
  assert.equal(await navigation.ensureMobilePageAccess('/pages/today/today'), true)
})
