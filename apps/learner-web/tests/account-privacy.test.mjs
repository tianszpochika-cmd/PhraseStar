import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '../../..')
function load(file, modules = {}) {
  const compiled = ts.transpileModule(readFileSync(resolve(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled)((name) => {
    if (!(name in modules)) throw new Error(`unexpected import ${name} from ${file}`)
    return modules[name]
  }, module, module.exports)
  return module.exports
}

const copy = load('packages/i18n/src/account-privacy.ts')

test('both languages say the same things with the same placeholders', () => {
  const zh = copy.accountPrivacyCopy('zh-CN')
  const en = copy.accountPrivacyCopy('en-US')
  assert.deepEqual(Object.keys(en), Object.keys(zh))
  for (const key of Object.keys(zh)) assert.equal(en[key].includes('{date}'), zh[key].includes('{date}'), key)
  assert.equal(copy.accountPrivacyError(422, zh), zh.passwordWrong)
  assert.equal(copy.accountPrivacyError(423, zh), zh.passwordLimited)
  assert.equal(copy.accountPrivacyError(503, zh), zh.failed)
  assert.equal(copy.accountPrivacyDate('not a date', 'zh-CN'), 'not a date')
})

class ApiError extends Error { constructor(message, status) { super(message); this.status = status } }
const respond = (path) => {
  if (path.endsWith('/current')) throw new ApiError('none', 404)
  return { data: path === '/auth/reauthentications' ? { reauthenticationRef: 'reauth_once' } : { path } }
}

function web(calls) {
  const client = (target) => ({
    get: async (path) => { calls.push({ target, path }); return respond(path) },
    post: async (path, body, options) => { calls.push({ target, path, body, key: options?.headers['Idempotency-Key'] }); return respond(path) },
  })
  return load('apps/learner-web/src/api/account-privacy.ts', {
    '../auth/access-token': { getInMemoryAccessToken: () => 'token', getInMemoryAuthSnapshot: () => null },
    '../platform/client-id': { createClientId: () => `key-${calls.length}` },
    '../platform/gateway': { getGatewayBaseUrl: () => 'gateway', getIamAuthBaseUrl: () => 'iam', requireIamAuthBaseUrl: (value) => value },
    './client': { ApiError, apiClient: client('gateway'), createApiClient: ({ baseUrl }) => client(baseUrl) },
  })
}

function mobile(calls) {
  const client = (target) => ({
    request: async (path, options) => { calls.push({ target, path, body: options?.data, key: options?.header?.['Idempotency-Key'] }); return respond(path) },
  })
  return load('apps/mobile/src/api/account-privacy.ts', {
    '../auth/access-token': { getInMemoryAuthRequestSnapshot: () => ({ accessToken: 'token' }) },
    '../platform/client-id': { createClientId: () => `key-${calls.length}` },
    '../platform/gateway': { getGatewayBaseUrl: () => 'http://gateway.test/api/v1' },
    './client': { MobileApiError: ApiError, mobileApiClient: client('gateway'), mobileIamBearerClient: client('iam') },
  })
}

for (const [name, start] of [['web', web], ['mobile', mobile]]) {
  test(`${name} sends the password only to IAM and each action with its own confirmation`, async () => {
    const calls = []
    const api = start(calls)
    await api.startExport('secret-password')
    await api.requestAccountDeletion('secret-password')
    await api.cancelAccountDeletion('del_1', 'secret-password')
    const withPassword = calls.filter((call) => JSON.stringify(call.body ?? {}).includes('secret-password'))
    assert.deepEqual(withPassword.map((call) => [call.target, call.path, call.body.purposeCode]), [
      ['iam', '/auth/reauthentications', 'DATA_EXPORT'],
      ['iam', '/auth/reauthentications', 'ACCOUNT_DELETION'],
      ['iam', '/auth/reauthentications', 'ACCOUNT_DELETION_CANCEL'],
    ])
    const writes = calls.filter((call) => call.body)
    assert.equal(writes.every((call) => Boolean(call.key)), true)
    assert.deepEqual(writes.filter((call) => call.target === 'gateway').map((call) => [call.path, call.body.reauthenticationRef]), [
      ['/privacy/exports', 'reauth_once'], ['/iam/account-deletions', 'reauth_once'], ['/iam/account-deletions/del_1/cancel', 'reauth_once'],
    ])
    assert.equal(await api.readCurrentDeletion(), null)
  })
}
