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

const text = load('packages/i18n/src/support-text.ts')
const replies = load('packages/domain/src/local-ticket-replies.ts')

test('both languages say the same things, and the topics match the contract', () => {
  const zh = text.supportTextCopy('zh-CN')
  const en = text.supportTextCopy('en-US')
  assert.deepEqual(Object.keys(en), Object.keys(zh))
  assert.equal(text.supportTextError(429, zh), zh.limited)
  assert.equal(text.supportTextError(409, zh), zh.changed)
  assert.equal(text.supportTextError(0, zh), zh.failed)
  const { schemas } = JSON.parse(readFileSync(resolve(root, 'packages/contracts/openapi/v1/openapi.json'), 'utf8')).components
  const request = schemas.SupportTextTicketRequest.properties
  assert.deepEqual([...text.SUPPORT_CATEGORIES].sort(), [...request.categoryCode.enum].sort())
  assert.equal(text.SUPPORT_TEXT_LIMIT, request.message.maxLength)
  for (const code of text.SUPPORT_CATEGORIES) assert.notEqual(text.supportCategory(code, 'zh-CN'), text.supportCategory(code, 'en-US'))
})

const clients = {
  web: (calls) => load('apps/learner-web/src/api/support.ts', {
    '../../../../packages/domain/src/local-ticket-replies': replies,
    '../platform/client-id': { createClientId: (prefix) => `${prefix}-1` },
    './client': { apiClient: {
      get: async (path) => { calls.push(['GET', path]); return { data: { path } } },
      post: async (path, body, options) => { calls.push(['POST', path, body, options.headers['Idempotency-Key']]); return { data: { path } } },
    } },
  }),
  mobile: (calls) => load('apps/mobile/src/api/support.ts', {
    '../../../../packages/domain/src/local-ticket-replies': replies,
    '../platform/client-id': { createClientId: (prefix) => `${prefix}-1` },
    './client': { mobileApiClient: { request: async (path, options) => {
      calls.push(options ? [options.method, path, options.data, options.header['Idempotency-Key']] : ['GET', path])
      return { data: { path } }
    } } },
  }),
}

for (const [name, create] of Object.entries(clients)) {
  test(`${name} sends the text once per key and only to the ticket it belongs to`, async () => {
    const calls = []
    const api = create(calls)
    const request = { categoryCode: 'TECHNICAL', message: '听力停了' }
    await api.createTextTicket(request, 'key-1')
    await api.readSupportConversation('a/b')
    await api.sendSupportMessage('ticket-1', '补充', 'key-2')
    assert.deepEqual(calls, [
      ['POST', '/support/text-tickets', request, 'key-1'],
      ['GET', '/support/tickets/a%2Fb/conversation'],
      ['POST', '/support/tickets/ticket-1/conversation', { message: '补充' }, 'key-2'],
    ])
  })
}
