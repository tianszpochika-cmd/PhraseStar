import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
import { identify, routeAllowed, localAiDeny } from '../../../scripts/dev/local-ai-proxy.mjs'

const { readEvents, localAiClient } = await import('../../../packages/domain/src/local-ai/client.ts')
const { localAiCopy } = await import('../../../packages/i18n/src/local-ai.ts')

test('development route and synthetic principal are both fixed by the proxy', () => {
  const user = { principalId: 'demo', tenantId: 'isolated', sessionId: 'test', status: 'ACTIVE',
    permissions: ['learning.plan.read', 'admin.content.write'], adultGate: { status: 'PASSED', learningAccess: 'ELIGIBLE' },
    consentState: { accepted: true } }
  const id = createHash('sha256').update(JSON.stringify([user.tenantId, user.principalId])).digest('hex')
  assert.equal(identify(user, { alpha: id }, 'learner'), 'alpha')
  assert.equal(identify(user, { alpha: id }, 'admin'), null)
  assert.equal(identify(user, { editor: id }, 'admin'), 'editor')
  assert.equal(identify(user, { editor: id }, 'learner'), null)
  assert.equal(identify(user, { alpha: id, beta: id }, 'learner'), null)
  for (const patch of [{ principalId: 'other' }, { tenantId: 'other' }, { sessionId: null }, { status: 'RESTRICTED' },
    { permissions: [] }, { adultGate: { status: 'PASSED' } }, { consentState: { accepted: false } }]) {
    assert.equal(identify({ ...user, ...patch }, { alpha: id }, 'learner'), null)
  }
  const turn = '/turns/' + randomUUID()
  assert.equal(routeAllowed('GET', turn + '/events'), true)
  assert.equal(routeAllowed('DELETE', turn + '/events'), false)
  assert.equal(routeAllowed('DELETE', turn + '/suggestion'), true)
  assert.equal(routeAllowed('GET', '/courses'), true)
  assert.equal(routeAllowed('POST', '/courses'), false)
  const conversation = '/history/' + randomUUID()
  assert.equal(routeAllowed('DELETE', conversation), true)
  assert.equal(routeAllowed('GET', conversation), false)
  assert.equal(routeAllowed('DELETE', conversation + '/..'), false)
  assert.equal(routeAllowed('DELETE', '/history/not-a-uuid'), false)
  for (const target of ['//example.invalid', '/history?x=y', turn + '/../../', '/%2f', '/audit#next', '/turns/0']) {
    assert.equal(routeAllowed('GET', target), false)
  }
  assert.ok(localAiDeny.includes('**/.runtime/**'))
  assert.equal(localAiCopy('fr').heading, localAiCopy('zh-CN').heading)
  assert.notEqual(localAiCopy('en-US').heading, localAiCopy('zh-CN').heading)
})

test('streaming parses split UTF-8, validates replay and rejects mismatched final content', async () => {
  const id = randomUUID()
  const receipt = { request_id: id }
  const result = { message: '你好，请用 borrow。', retry: 'Try.' }
  const final = { ...receipt, synthetic: true, state: 'DELIVERED', provider: 'qwen4-35b-a3b-local', result }
  const event = (name, data) => 'event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n'
  const content = JSON.stringify(result)
  const stream = last => {
    const body = event('state', receipt) + event('progress', { fragments: 5 })
      + event('delta', { chunk: content.slice(0, 16) }) + event('delta', { chunk: content.slice(16) })
      + (last ? event('final', last) : '')
    return new ReadableStream({
      start(controller) {
        for (const byte of new TextEncoder().encode(body)) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    })
  }
  const progress = []
  assert.deepEqual(await readEvents(stream(final), receipt, event => progress.push(event)), final)
  assert.equal(progress[0].fragments, 5)
  assert.ok(progress[1].preview.startsWith('你好'))
  assert.equal(progress.at(-1).preview, result.message)
  for (const invalid of [null, { ...final, request_id: randomUUID() }, { ...final, result: { message: 'other' } }]) {
    await assert.rejects(readEvents(stream(invalid), receipt, () => {}))
  }
})

test('owner change blocks responses and forbids reuse of a mounted client', async t => {
  const owner = { subject: 'demo', generation: 1, authenticated: true, accessToken: 'demo' }
  const api = localAiClient(() => ({ ...owner }))
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/__local_ai/history')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    owner.generation++
    return Response.json([])
  })
  await assert.rejects(api.history(), { status: 401 })
  await assert.rejects(api.knowledge(), { status: 401 })
  api.dispose()
  assert.equal(fetch.mock.callCount(), 1)
})

test('replay never regenerates a turn and deletion targets just the selected conversation', async t => {
  const api = localAiClient(() => ({ subject: 'demo', generation: 1, authenticated: true, accessToken: 'demo' }))
  const root = randomUUID(), child = randomUUID()
  const saved = { request_id: child, synthetic: true, state: 'DELIVERED', task: 'tutor',
    result: { message: 'Use must.' }, course: { version: 6 }, prompt_version: '1.1.0' }
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(init.cache, 'no-store')
    if (path === '/__local_ai/courses' && init.method === 'GET') return Response.json([])
    if (path === '/__local_ai/turns/' + child && init.method === 'GET') return Response.json(saved)
    assert.equal(path, '/__local_ai/history/' + root)
    assert.equal(init.method, 'DELETE')
    assert.match(init.headers['Idempotency-Key'], /^[a-f0-9-]{36}$/)
    return new Response(null, { status: 204 })
  })
  assert.deepEqual(await api.courses(), [])
  assert.deepEqual(await api.replay(child), saved)
  await api.forget(root)
  await assert.rejects(api.forget('../history'), { status: 422 })
  await assert.rejects(api.replay('../turns'), { status: 422 })
  saved.request_id = root
  await assert.rejects(api.replay(child), { status: 502 })
  assert.equal(fetch.mock.callCount(), 4)
})
