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
    '../platform/page-show': { onPageShow: (fn) => { hooks.show = fn }, onPagePull: (fn) => { hooks.pull = fn } },
    '../platform/uni-runtime': { getUniRuntime: () => ({ stopPullDownRefresh: () => calls.push('stop'), showToast: ({ title }) => calls.push(title), pageScrollTo: ({ scrollTop }) => calls.push(`top ${scrollTop}`) }) },
    '../platform/experience': { mobileT: (key) => key },
    '../platform/touch': { refreshFailed: () => calls.push('refreshFailed') },
  })
  return { hooks, calls }
}

test('SlideFx respects the latest directions without shadowing its can prop on H5', () => {
  const source = read('src/components/SlideFx.vue').match(/<script module="slide" lang="renderjs">([\s\S]+?)<\/script>/)[1]
  const render = new Function(source.replace('export default', 'return'))()
  const distances = []
  const state = { ...render.data(), ...render.methods, put: x => distances.push(x) }
  assert.equal(Object.hasOwn(state, 'can'), false)
  const moveLeft = () => {
    state.from = { x: 120, y: 60 }
    state.move({ touches: [{ clientX: 80, clientY: 60 }] })
  }
  state.allow('right')
  moveLeft()
  state.allow('left edge')
  moveLeft()
  assert.deepEqual(distances, [-40])
})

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

function bar(active, shared = { from: 0 }) {
  const hooks = {}; const calls = []
  const { state } = mount('src/components/GlassTabBar.vue', { active }, {
    vue: require('vue'), '../platform/page-show': { onPageShow: (fn) => { hooks.show = fn }, onPageHide: (fn) => { hooks.hide = fn } }, './AppIcon.vue': {},
    '../platform/experience': { mobileT: (key) => key },
    '../platform/tabs': { MOBILE_TABS: ['home', 'b2-practice', 'learn', 'profile'].map((page) => ({ page, path: `/pages/${page}/${page}` })), enterTab: (index) => { const { from } = shared; shared.from = index; return from } },
    '../platform/uni-runtime': { getUniRuntime: () => ({ pageScrollTo: ({ scrollTop }) => calls.push(`top ${scrollTop}`) }), openUniPage: (path) => calls.push(path) },
  })
  return { state, hooks, calls }
}

test('the open tab goes to the top, another tab opens and its drop moves at once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { state, hooks, calls } = bar(1)
  hooks.show()
  assert.equal(state.from.value, 0)
  state.go(1)
  assert.deepEqual(calls.splice(0), ['top 0'])
  state.go(2)
  t.mock.timers.tick(140)
  // Both platform branches run here, because the test does not drop the conditional comments.
  assert.deepEqual([...new Set(calls)], ['/pages/learn/learn'])
  assert.deepEqual([state.from.value, state.at.value], [1, 2])
  t.mock.timers.tick(900)
  assert.equal(state.at.value, 1, 'back when the page did not open')
})

test('a tab left through the bar stays hidden until it is shown again, and one covered by another page does not', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { state, hooks } = bar(0)
  hooks.show()
  hooks.hide()
  assert.equal(state.away.value, false, 'a page opened on top slides back over visible content')
  hooks.show()
  state.go(2)
  hooks.hide()
  assert.equal(state.away.value, true)
  hooks.show()
  assert.equal(state.away.value, false)
  state.go(2)
  t.mock.timers.tick(900)
  hooks.hide()
  assert.equal(state.away.value, false, 'the tab did not open that time')
})

test('nothing in the App vibrates', () => {
  const files = fs.readdirSync(new URL('../src', import.meta.url), { recursive: true }).filter((file) => /\.(vue|ts)$/.test(file))
  for (const file of files) assert.doesNotMatch(read(`src/${file}`), /vibrate|haptic/i, file)
})

test('a swiped row runs its action once, closes itself, and does nothing when disabled', async () => {
  const modules = { vue: require('vue') }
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

test('settings and the practice panel have no switch for motion or picture quality', () => {
  for (const file of ['src/pages/settings/settings.vue', 'src/components/b10/B10StatusPanel.vue', 'src/pages/b2-practice/b2-practice.vue']) {
    assert.doesNotMatch(read(file), /setMobileMotion|setMobileQuality|chooseMotion|chooseQuality/, file)
  }
})

test('every skeleton says it is loading and hides its blocks from screen readers', () => {
  const source = read('src/components/SkeletonScreen.vue')
  assert.match(source, /role="status" aria-live="polite" aria-busy="true"/)
  assert.match(source, /<text class="sk-label">\{\{ label \}\}<\/text>/)
  const blocks = [...source.matchAll(/<view [^>]*class="sk-pane[^>]*>|<view [^>]*class="sk-hero[^>]*>/g)].map((match) => match[0])
  assert.ok(blocks.length >= 4)
  for (const block of blocks) assert.match(block, /aria-hidden="true"/)
})

test('one back button: pages have no back text and no back icon of their own', () => {
  const dir = path.join(app, 'src/pages')
  for (const name of fs.readdirSync(dir)) {
    const file = `src/pages/${name}/${name}.vue`
    if (fs.existsSync(path.join(app, file))) assert.doesNotMatch(read(file), /back-icon-src|class="(learn-return|today-back)"/, file)
  }
  assert.match(read('src/components/MobilePageHeader.vue'), /<AppIcon name="back"/)
})

test('components hear about page show through the shared hook, because H5 only tells the page', () => {
  const dir = path.join(app, 'src/components')
  for (const name of fs.readdirSync(dir, { recursive: true }).filter((file) => String(file).endsWith('.vue'))) assert.doesNotMatch(read(`src/components/${name}`), /\bon(Show|Hide)\b[^\n]*from '@dcloudio\/uni-app'/, String(name))
})
