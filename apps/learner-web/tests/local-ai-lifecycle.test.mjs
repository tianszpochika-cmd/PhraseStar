import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { Script } from 'node:vm'

const require = createRequire(new URL('../package.json', import.meta.url))
const ts = require('typescript'), vue = require('vue')
class LabError extends Error {
  constructor(status) { super('LabError'); this.status = status }
}
const ui = { errors: { 401: 'signin', 403: 'denied', 429: 'wait', 503: 'offline' }, unavailable: 'unavailable' }
const course = { code: 'lab.practice.air', version: 8, level: 'A2', title: 'Test' }
const row = { request_id: 'own', conversation_id: 'own', task: 'tutor', turn: 1, available: true,
  text: 'Explain this point.', reply: 'Practice answer.', source_ids: ['course-id'], level: 'A2', course }
const answer = { ...row, state: 'DELIVERED', result: { message: row.reply, retry: 'What next?' } }

// Exercise the actual composition functions with real Vue reactivity and a controlled document.
// No browser storage, application session, network or model is used.
function panel(t, mode, api, hidden = false) {
  const learner = mode === 'learner'
  const path = learner ? '../src/components/LocalAiLab.vue' : '../../admin-web/src/components/LocalAiLab.vue'
  const source = readFileSync(new URL(path, import.meta.url), 'utf8').split('<script setup lang="ts">')[1].split('</script>')[0]
  const names = learner ? 'history, record, notes, alert, resume, refresh, previous, reset, previewReview, reviewed, agreed, send' : 'topic, generate, alert, audit'
  const compiled = ts.transpileModule(source + '\nexport { ' + names + ' }', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const scope = vue.effectScope(), exports = {}, document = new EventTarget(), window = new EventTarget()
  let mount, stop
  document.hidden = hidden
  function resolve(id) {
    if (id === 'vue') return { ...vue, onMounted: handler => { mount = handler }, onBeforeUnmount: handler => { stop = handler } }
    if (id.includes('/local-ai/client')) return { LabError, localAiClient: () => ({ dispose() {}, ...api }) }
    if (id.endsWith('/LocalAiDraft') || id.endsWith('/LocalAiDraftOwner')) return {}
    if (id.endsWith('/LocalAiReviewSource')) return { benchmarkMode: false,
      readReviewSource: () => api.readReviewSource(), confirmReview: (v, minutes) =>
        ({ task: 'review', confirmation: { source: 'local-skills-v1', confirmed: true, revision: v.revision },
          snapshot: v.snapshot, minutes }) }
    if (id.includes('i18n/local-ai')) return { localAiCopy: () => ({ ...ui, advice: { stale:'stale', hidden:'hidden' } }) }
    if (id.includes('learning-ui')) return { useLearningUi: () => ({ locale: vue.ref('en') }) }
    if (id.includes('auth/i18n')) return { authLocale: vue.ref('en') }
    if (id.includes('auth/access-token') || id.endsWith('AppIcon.vue')) return {}
    throw new Error('Unmapped dependency ' + id)
  }
  scope.run(() => new Script(compiled).runInNewContext({ require: resolve, exports, document, window }))
  t.after(() => { stop(); scope.stop() })
  mount()
  return { ...exports, focus: () => window.dispatchEvent(new Event('focus')),
    visibility(value) { document.hidden = value; document.dispatchEvent(new Event('visibilitychange')) } }
}

test('hidden entry waits, one visible cycle performs one history read and never loads unused notes', async t => {
  const calls = { history: 0, courses: 0, knowledge: 0, replay: 0 }
  const view = panel(t, 'learner', {
    async history() { calls.history++; return [row] },
    async courses() { calls.courses++; return [course] },
    async knowledge() { calls.knowledge++; return [] },
    async replay() { calls.replay++; return answer },
  }, true)
  assert.equal(calls.history, 0)
  view.visibility(false)
  view.focus()
  await flush()
  assert.deepEqual(calls, { history: 1, courses: 1, knowledge: 0, replay: 0 })
  await view.resume(row)
  view.visibility(true)
  await flush()
  assert.equal(calls.history, 1)
  view.visibility(false)
  view.focus()
  assert.equal(view.record.value, undefined)
  await flush()
  assert.deepEqual(calls, { history: 2, courses: 1, knowledge: 0, replay: 2 })
  assert.equal(view.record.value.request_id, row.request_id)
})

test('revoked course never reveals saved text on return or asks for its answer again', async t => {
  let revoked = false, replays = 0
  const view = panel(t, 'learner', {
    async history() { return [revoked ? { ...row, course: undefined, text: '', reply: '', available: false } : row] },
    async courses() { return [course] }, async replay() { replays++; return answer },
  })
  await flush()
  await view.resume(row)
  revoked = true
  view.focus()
  await flush()
  assert.equal(view.record.value, undefined)
  assert.equal(view.previous.value, undefined)
  assert.equal(view.history.value[0].text, '')
  assert.equal(view.alert.value, 'unavailable')
  assert.equal(replays, 1)
})

test('429 from catalog, selected replay or needed notes is explicit and never triggers a refresh loop', async t => {
  for (const point of ['catalog', 'replay', 'knowledge']) {
    let calls = 0, requests = 0
    const synthetic = { ...row, course: undefined, source_ids: ['synthetic-term'] }
    const view = panel(t, 'learner', {
      async history() { calls++; return [synthetic] },
      async courses() { if (point === 'catalog') throw new LabError(429); return [] },
      async replay() { if (point === 'replay') throw new LabError(429); return { ...answer, ...synthetic } },
      async knowledge() { requests++; throw new LabError(429) },
    })
    await flush()
    if (point !== 'catalog') await view.resume(synthetic)
    await flush()
    assert.equal(view.alert.value, 'wait')
    assert.equal(calls, 1)
    assert.equal(requests, point === 'knowledge' ? 1 : 0)
    assert.equal(view.record.value, undefined)
    assert.equal(view.notes.value.length, 0)
    assert.equal(view.history.value.length, 0)
  }
})

test('hidden editor waits, 429 on submission clears stale audit without a followup request', async t => {
  let calls = 0
  const view = panel(t, 'admin', {
    async audit() { calls++; return [{ id: 'old' }] }, async send() { throw new LabError(429) },
  }, true)
  assert.equal(calls, 0)
  view.visibility(false)
  await flush()
  view.topic.value = 'An art class.'
  await view.generate()
  assert.equal(view.alert.value, 'wait')
  assert.equal(calls, 1)
  assert.equal(view.audit.value.length, 0)
})

test('account advice is never sent on denial, empty progress or a changed preview', async t => {
  for (const reason of ['denied', 'empty', 'offline', 'changed', 'hidden']) {
    let calls = 0, sent = 0
    const view = panel(t, 'learner', {
      async history() { return [] }, async courses() { return [] },
      async send() { sent++ },
      async readReviewSource() {
        if (reason === 'denied') throw new LabError(403)
        if (reason === 'offline') throw new LabError(503)
        return { revision: ++calls, snapshot: reason === 'empty' ? [] : [{point:'grammar', pending:1}] }
      },
    })
    await flush()
    view.reset('review')
    await view.previewReview()
    await view.send()
    assert.equal(sent, 0)
    if (reason === 'denied' || reason === 'offline') {
      assert.equal(view.alert.value, reason)
      assert.equal(view.reviewed.value, undefined)
    }
    view.agreed.value = true
    if (reason === 'hidden') view.visibility(true)
    await view.send()
    if (reason === 'changed') assert.equal(view.alert.value, 'stale')
    assert.equal(sent, 0)
  }
})
