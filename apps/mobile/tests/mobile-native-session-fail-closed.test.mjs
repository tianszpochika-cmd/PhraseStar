import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const vue = require('vue')
const pinia = require('pinia')
const appRoot = path.resolve(import.meta.dirname, '..')
const source = fs.readFileSync(path.join(appRoot, 'src/stores/session.ts'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

const REFRESH_KEY = 'yx.auth.mobile.refresh-token'
let token = null
let identity = null
let adapter = null
let runtime = null
let refreshCalls = 0
let secure = null
let registeredSecure = null

function makeAdapter() {
  return {
    async login() {
      return {
        accessToken: 'synthetic-access',
        refreshToken: 'synthetic-refresh',
        deviceId: 'synthetic-device',
        sessionId: 'synthetic-session',
        adultGate: { status: 'PASSED', learningAccess: 'ELIGIBLE' },
      }
    },
    async register() { throw new Error('unused') },
    async refresh() { refreshCalls += 1; return { accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' } },
    async getPermissions() {
      return { principal: { subject: 'subject-A' }, permissions: ['learning.plan.read'], adultGate: 'PASSED', adultLearningAccess: 'ELIGIBLE' }
    },
    async logout() {},
    async revoke() {},
  }
}

const module = { exports: {} }
new Function('require', 'module', 'exports', compiled)((name) => {
  if (name === 'vue') return vue
  if (name === 'pinia') return pinia
  if (name === '../auth/access-token') return {
    getInMemoryAccessToken: () => token,
    setInMemoryAccessToken: (value) => { token = value },
    setInMemoryRequestIdentity: (value) => { identity = value },
  }
  if (name === '../auth/auth-failure-copy') return { mobileAuthFailureMarker: (error) => error instanceof Error ? error.message : 'failed' }
  if (name === '../auth/gateway-auth') return { createGatewayMobileAuthAdapter: () => adapter, safeMobileReturnTo: (value) => value }
  if (name === '../platform/uni-runtime') return {
    getUniRuntime: () => runtime,
    isNativeAppRuntime: () => true,
  }
  if (name === '../platform/secure-storage-provider') return {
    resolveSecureStorage: () => (
      typeof runtime?.getSecureStorage === 'function' ? runtime.getSecureStorage() : registeredSecure ?? undefined
    ),
  }
  if (name === './learning-cache') return { removeAllLearningCaches() {} }
  throw new Error(`unexpected import ${name}`)
}, module, module.exports)

const { useSessionStore } = module.exports

function load() {
  pinia.setActivePinia(pinia.createPinia())
  token = null; identity = null; refreshCalls = 0
  registeredSecure = null
  adapter = makeAdapter()
  runtime = {
    request() {},
    getStorageSync: () => '',
    setStorageSync() {},
    removeStorageSync() {},
  }
  if (secure) runtime.getSecureStorage = () => secure
  const session = useSessionStore()
  session.setAuthAdapter(adapter)
  return session
}

test('native session login stays fail-closed when no secure provider exists', async () => {
  secure = null
  const session = load()
  assert.equal(await session.login('A', 'synthetic-password'), false)
  assert.equal(session.status, 'error')
  assert.match(session.lastError, /安全存储不可用/)
  assert.equal(session.accessToken, null)
  assert.equal(token, null)
})

test('native session login clears the in-memory session when secure write fails', async () => {
  secure = {
    getItem: () => null,
    setItem: () => { throw new Error('synthetic keychain write failure') },
    removeItem() {},
  }
  const session = load()
  assert.equal(await session.login('A', 'synthetic-password'), false)
  assert.equal(session.status, 'error')
  assert.match(session.lastError, /安全存储写入失败/)
  assert.equal(session.$state.accessToken, null)
  assert.equal(token, null)
})

test('a platform-registered provider is wired into the session boundary', async () => {
  const values = new Map()
  secure = null
  const session = load()
  registeredSecure = {
    getItem(key) { return values.get(key) ?? null },
    setItem(key, value) { values.set(key, value) },
    removeItem(key) { values.delete(key) },
  }
  assert.equal(await session.login('A', 'synthetic-password'), true, session.lastError ?? 'login failed')
  assert.equal(session.status, 'authenticated')
  assert.equal(values.get(REFRESH_KEY), 'synthetic-refresh')
  session.clear()
  assert.equal(values.has(REFRESH_KEY), false)
})

test('an existing optional provider is used without an ordinary-storage fallback', async () => {
  const values = new Map()
  secure = {
    getItem(key) { return values.get(key) ?? null },
    setItem(key, value) { values.set(key, value) },
    removeItem(key) { values.delete(key) },
  }
  const session = load()
  assert.equal(await session.login('A', 'synthetic-password'), true)
  assert.equal(session.status, 'authenticated')
  assert.equal(values.get(REFRESH_KEY), 'synthetic-refresh')
  assert.equal(session.$state.accessToken, 'synthetic-access')
  session.clear()
  assert.equal(values.has(REFRESH_KEY), false)
  assert.equal(session.status, 'unauthenticated')
})

test('secure read failure restores to unauthenticated without a plain-storage or network fallback', async () => {
  secure = {
    getItem: () => { throw new Error('synthetic keychain read failure') },
    setItem() {},
    removeItem() {},
  }
  const session = load()
  await session.restore()
  assert.equal(session.status, 'unauthenticated')
  assert.equal(session.$state.accessToken, null)
  assert.equal(refreshCalls, 0)
})

function keychain(entries = {}) {
  const values = new Map(Object.entries(entries))
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) }, removeItem: (key) => { values.delete(key) } }
}
function plainStorage(entries = {}) {
  const values = new Map(Object.entries(entries))
  Object.assign(runtime, { getStorageSync: (key) => values.get(key) ?? '', setStorageSync: (key, value) => { values.set(key, value) }, removeStorageSync: (key) => { values.delete(key) } })
  return values
}
const DEVICE_KEY = 'yx.auth.mobile.device-id'
const failure = (status) => Object.assign(new Error(`synthetic ${status}`), { status })

test('a native refresh sends the device id that belongs to the saved credential', async () => {
  secure = keychain({ [REFRESH_KEY]: 'saved-refresh' })
  const session = load()
  const plain = plainStorage({ [DEVICE_KEY]: 'saved-device' })
  let sent
  adapter.refresh = async (body) => { sent = body; return { accessToken: 'synthetic-access', refreshToken: 'next-refresh' } }
  await session.restore()
  assert.deepEqual(sent, { refreshToken: 'saved-refresh', deviceId: 'saved-device' })
  assert.equal(session.isAuthenticated, true)
  assert.equal(secure.values.get(REFRESH_KEY), 'next-refresh')
  assert.equal([...plain.values()].some((value) => String(value).includes('refresh')), false)
  session.clear()
  assert.equal(plain.has(DEVICE_KEY), false)
})

for (const status of [0, 429, 503]) {
  test(`a start interrupted by ${status} keeps the saved sign-in and can resume`, async () => {
    secure = keychain({ [REFRESH_KEY]: 'saved-refresh' })
    const session = load()
    plainStorage({ [DEVICE_KEY]: 'saved-device' })
    const working = adapter.refresh
    adapter.refresh = async () => { throw failure(status) }
    await session.restore()
    assert.equal(session.isAuthenticated, false)
    assert.equal(session.resumable, true)
    assert.equal(token, null)
    assert.equal(secure.values.get(REFRESH_KEY), 'saved-refresh')
    assert.equal(await session.resume(), false)
    assert.equal(session.resumable, true)
    adapter.refresh = working
    assert.equal(await session.resume(), true)
    assert.equal(session.isAuthenticated, true)
    assert.equal(session.resumable, false)
  })
}

test('a rejected credential is deleted and is not tried again', async () => {
  secure = keychain({ [REFRESH_KEY]: 'saved-refresh' })
  const session = load()
  plainStorage({ [DEVICE_KEY]: 'saved-device' })
  let calls = 0
  adapter.refresh = async () => { calls += 1; throw failure(401) }
  await session.restore()
  assert.equal(session.resumable, false)
  assert.equal(secure.values.has(REFRESH_KEY), false)
  assert.equal(await session.resume(), false)
  assert.equal(calls, 1)
})

test('a locked Keychain keeps the sign-in for the next try', async () => {
  secure = keychain({ [REFRESH_KEY]: 'saved-refresh' })
  const read = secure.getItem
  secure.getItem = () => { throw new Error('errSecInteractionNotAllowed') }
  const session = load()
  plainStorage({ [DEVICE_KEY]: 'saved-device' })
  await session.restore()
  assert.equal(session.isAuthenticated, false)
  assert.equal(session.resumable, true)
  secure.getItem = read
  assert.equal(await session.resume(), true)
})

test('signing out leaves nothing to resume', async () => {
  secure = keychain()
  const session = load()
  plainStorage()
  assert.equal(await session.login('A', 'synthetic-password'), true)
  await session.logout()
  assert.equal(session.resumable, false)
  assert.equal(secure.values.has(REFRESH_KEY), false)
  assert.equal(await session.resume(), false)
})
