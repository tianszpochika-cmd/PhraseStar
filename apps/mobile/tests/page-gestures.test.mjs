import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(app, 'package.json'))
const { parse, compileScript } = require('@vue/compiler-sfc')
const read = (file) => fs.readFileSync(path.join(app, file), 'utf8')

function mount(file, props, modules) {
  const { descriptor } = parse(read(file), { filename: file })
  const script = compileScript(descriptor, { id: 'test', inlineTemplate: false })
  const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => { if (!(name in modules)) throw new Error(`unexpected import ${name}`); return modules[name] }, module, module.exports)
  const events = []
  return { state: module.exports.default.setup(props, { expose() {}, emit: (name) => events.push(name) }), events }
}

function gestures(refresh) {
  const hooks = {}; const calls = []
  mount('src/components/PageGestures.vue', { refresh }, {
    vue: { ...require('vue'), getCurrentInstance: () => null, watch: () => {} },
    '@dcloudio/uni-app': { onPullDownRefresh: (fn) => { hooks.pull = fn }, onShow: (fn) => { hooks.show = fn }, onTabItemTap: (fn) => { hooks.tab = fn } },
    '../platform/uni-runtime': { getUniRuntime: () => ({ stopPullDownRefresh: () => calls.push('stop'), showToast: ({ title }) => calls.push(title), pageScrollTo: ({ scrollTop }) => calls.push(`top ${scrollTop}`) }) },
    '../platform/experience': { mobileT: (key) => key },
    '../platform/touch': { haptic() {} },
  })
  return { hooks, calls }
}

test('a pull reads once at a time and always puts the spinner away', async () => {
  let reads = 0
  const { hooks, calls } = gestures(async () => { reads += 1 })
  await Promise.all([hooks.pull(), hooks.pull()])
  assert.equal(reads, 1)
  assert.deepEqual(calls, ['stop'])
  await hooks.pull()
  assert.equal(reads, 2)
})

test('only a refresh that reports false shows the connection message, and a throw still stops the spinner', async () => {
  const failed = gestures(async () => false)
  await failed.hooks.pull()
  assert.deepEqual(failed.calls, ['stop', 'refreshFailed'])
  const thrown = gestures(async () => { throw new Error('x') })
  await thrown.hooks.pull()
  assert.deepEqual(thrown.calls, ['stop'])
})

test('tapping the open tab goes to the top, opening a tab does not', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 })
  const { hooks, calls } = gestures()
  hooks.show(); calls.length = 0
  hooks.tab()
  assert.deepEqual(calls, [])
  t.mock.timers.tick(600)
  hooks.tab()
  assert.deepEqual(calls, ['top 0'])
})

test('a swiped row runs its action once, closes itself, and does nothing when disabled', async () => {
  const modules = { vue: require('vue'), '../platform/touch': { haptic() {} } }
  const open = mount('src/components/SwipeRow.vue', { action: 'x' }, modules)
  open.state.moved({ detail: { scrollLeft: 96 } })
  open.state.run()
  assert.equal(open.state.offset.value, 96)
  await Promise.resolve()
  assert.equal(open.state.offset.value, 0)
  assert.deepEqual(open.events, ['run'])
  const off = mount('src/components/SwipeRow.vue', { action: 'x', disabled: true }, modules)
  off.state.run()
  assert.deepEqual(off.events, [])
})

test('every page with pull to refresh turns it on, and the study desk ignores a second tap on a new step', () => {
  const pages = JSON.parse(read('src/pages.json').replace(/^\s*\/\/.*$/gm, '')).pages
  for (const page of pages.filter((entry) => entry.style?.enablePullDownRefresh)) assert.match(read(`src/${page.path}.vue`), /<PageGestures[^>]*:refresh=/, page.path)
  const desk = read('src/components/StudyDesk.vue')
  assert.match(desk, /function choose\(value:string\) \{\s*if\(tooSoon\(\)/)
})
