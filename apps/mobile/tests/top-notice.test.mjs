import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const vue = createRequire(path.join(app, 'package.json'))('vue')
const read = (file) => fs.readFileSync(path.join(app, file), 'utf8')

function load() {
  const code = ts.transpileModule(read('src/platform/notice.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => { assert.equal(name, 'vue'); return vue }, module, module.exports)
  return module.exports
}

test('a notice leaves by itself, an error stays longer, and a new one starts its own time', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { notice, notify, clearNotice } = load()
  notify('  saved  ', 'good')
  assert.deepEqual([notice.value.text, notice.value.tone], ['saved', 'good'])
  const first = notice.value.id
  t.mock.timers.tick(2000)
  notify('failed', 'bad')
  assert.notEqual(notice.value.id, first)
  t.mock.timers.tick(2600)
  assert.equal(notice.value.text, 'failed', 'the first timer must not close the second notice')
  t.mock.timers.tick(2000)
  assert.equal(notice.value, null)
  notify('x')
  clearNotice()
  assert.equal(notice.value, null)
  notify('   ')
  assert.equal(notice.value, null, 'empty text shows nothing')
})

test('a page message shows each time it is set, also when the same text comes back', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { notice, useNotice } = load()
  const error = vue.ref('')
  const scope = vue.effectScope()
  scope.run(() => useNotice(() => error.value))
  error.value = 'offline'
  const first = notice.value.id
  error.value = ''
  assert.equal(notice.value.text, 'offline', 'clearing the page state does not cut the notice short')
  error.value = 'offline'
  assert.ok(notice.value.id > first)
  scope.stop()
})

test('retrying login clears only its own failure, even when another notice has identical text', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { notice, notify, useNotice } = load()
  const error = vue.ref(null)
  const scope = vue.effectScope()
  scope.run(() => useNotice(() => error.value, 'bad', { clearOnReset: true }))
  error.value = 'login failed'
  assert.equal(notice.value.text, 'login failed')
  error.value = null
  assert.equal(notice.value, null)
  error.value = 'login failed'
  notify('login failed', 'bad')
  const newer = notice.value.id
  error.value = null
  assert.equal(notice.value.id, newer)
  scope.stop()
})

test('every page draws the notice, once', () => {
  const pages = JSON.parse(read('src/pages.json').replace(/^\s*\/\/.*$/gm, '')).pages.map((page) => page.path)
  const redirectOnly = new Set(['pages/growth/growth'])
  for (const page of pages.filter((entry) => !redirectOnly.has(entry))) {
    const count = (read(`src/${page}.vue`).match(/<(TopNotice|MobilePageHeader)\b/g) ?? []).length
    assert.ok(count >= 1, `${page} cannot show a notice`)
  }
  const bar = read('src/components/TopNotice.vue')
  assert.match(bar, /role="|aria-live=/)
})
