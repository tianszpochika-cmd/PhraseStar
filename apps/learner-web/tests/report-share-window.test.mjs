import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as vue from 'vue'

const first = 'a'.repeat(32)
const second = 'b'.repeat(32)
const active = { status: 'ACTIVE', newItems: 2 }

function openPage() {
  const raw = readFileSync(new URL('../src/pages/ReportSharePage.vue', import.meta.url), 'utf8')
  const source = raw.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
  const compiled = ts.transpileModule(source + '\nexport { status, publicReport, loadShare }', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const route = vue.reactive({ params: { ref: first } })
  const scope = vue.effectScope()
  const browser = new EventTarget()
  const document = Object.assign(new EventTarget(), { hidden: false })
  const calls = []
  const fetch = (url, options) => new Promise(resolve => calls.push({ url, options, resolve }))
  const lifecycle = {}
  const modules = {
    vue: { ...vue, onMounted: cb => { lifecycle.mount = cb }, onBeforeUnmount: cb => { lifecycle.stop = cb } },
    'vue-router': { useRoute: () => route },
    '../platform/learning-ui': { useLearningUi: () => ({ locale: vue.ref('zh-CN') }) },
    '../platform/gateway': { getGatewayBaseUrl: () => 'https://gateway.test/api/v1' },
    '../../../../packages/i18n/src/mobile-resources/report-share-page': { reportSharePageCopy: () => ({}) },
  }
  const page = {}
  scope.run(() => new Function('require','exports','fetch','document','window',compiled)((name) => {
    if (!(name in modules)) throw new Error('Unexpected import: ' + name)
    return modules[name]
  }, page, fetch, document, browser))
  lifecycle.mount()
  return {
    page, calls, route, browser, document,
    respond: async (index, status, data) => {
      calls[index].resolve({ok: status >= 200 && status < 300, status, json: async () => data})
      await new Promise(resolve => setImmediate(resolve))
    },
    close: () => { lifecycle.stop(); scope.stop() },
  }
}

test('an anonymous route change clears prior data and ignores a stale response', async () => {
  const p = openPage()
  try {
    assert.equal(p.calls[0].options.credentials, 'omit')
    assert.equal(p.calls[0].options.cache, 'no-store')
    assert.equal(p.calls[0].options.referrerPolicy, 'no-referrer')
    p.route.params.ref = second
    await vue.nextTick()
    assert.ok(p.calls[0].options.signal.aborted)
    assert.ok(p.calls[1].url.endsWith(second))
    await p.respond(1, 200, { data: { status: 'EXPIRED' } })
    await p.respond(0, 200, active)
    assert.equal(p.page.status.value, 'EXPIRED')
    assert.equal(p.page.publicReport.value, null)
    p.route.params.ref = ['invalid']
    await vue.nextTick()
    assert.equal(p.page.status.value, 'NOT_FOUND')
    assert.equal(p.calls.length, 2)
  } finally { p.close() }
})

test('returning to a tab or restored page checks the share again before displaying it', async () => {
  const p = openPage()
  try {
    await p.respond(0, 200, active)
    assert.deepEqual(p.page.publicReport.value, active)
    p.document.hidden = true
    p.document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(p.page.publicReport.value, null)
    p.document.hidden = false
    p.document.dispatchEvent(new Event('visibilitychange'))
    await p.respond(1, 200, { status: 'REVOKED' })
    assert.equal(p.page.status.value, 'REVOKED')
    p.browser.dispatchEvent(new Event('pagehide'))
    p.browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    assert.equal(p.page.status.value, 'LOADING')
    await p.respond(2, 200, { status: 'EXPIRED' })
    assert.equal(p.page.status.value, 'EXPIRED')
    assert.equal(p.page.publicReport.value, null)
  } finally { p.close() }
  p.document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(p.calls.length, 3)
})

test('temporary errors and unknown response states are retryable, only 404 is not found', async () => {
  const p = openPage()
  try {
    for (const [i,code] of [403,503,200].entries()) {
      await p.respond(i, code, {status:'UNKNOWN'})
      assert.equal(p.page.status.value, 'ERROR')
      void p.page.loadShare()
    }
    await p.respond(3,404,{})
    assert.equal(p.page.status.value, 'NOT_FOUND')
  } finally { p.close() }
})

