import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** Keeps every action one tap away. The rules are in README.md under 操作要一步到位. */
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
const files = fs.readdirSync(src, { recursive: true })
  .filter((name) => /\.(vue|ts|scss)$/.test(name))
  .map((name) => ({ name: name.split(path.sep).join('/'), text: fs.readFileSync(path.join(src, name), 'utf8') }))
const count = (text, pattern) => (text.match(pattern) ?? []).length
const found = (pattern, skip = () => false) => Object.fromEntries(files
  .filter(({ name }) => !skip(name))
  .map(({ name, text }) => [name, count(text, pattern)])
  .filter(([, times]) => times > 0))

/** Pages and panels that the first release does not open. Check them again before they open. */
const CLOSED = /^(pages\/(b4-|b5-|b6-|world)|components\/(b2|b4|b11|b12)\/|components\/b10\/B10(ExerciseCard|ThemeBar)\.vue$)/
const closed = (name) => CLOSED.test(name)

test('no action hides behind a menu, a system sheet or a long press', () => {
  assert.deepEqual(found(/showActionSheet|showModal|@longpress|@longtap|@contextmenu|aria-haspopup|role="menu"/g), {})
})

test('no sheet comes up from the bottom', () => {
  assert.deepEqual(found(/ios-sheet--bottom|<uni-popup|type="bottom"/g), {})
})

test('choices are laid out on the page, not in a wheel', () => {
  assert.deepEqual(found(/<picker\b/g, closed), {})
})

test('only actions that are hard to take back ask once more', () => {
  assert.deepEqual(found(/role="(?:alert)?dialog"/g, closed), {
    'pages/assessment/assessment.vue': 2, // leave with an unsaved answer; start placement again
    'pages/b10-report/b10-report.vue': 1, // publish or withdraw a public report
    'pages/devices/devices.vue': 1, // sign a device out
    'pages/profile/profile.vue': 1, // sign out
    'pages/settings/settings.vue': 1, // withdraw learning consent
  })
})

const require = createRequire(import.meta.url)
async function openPanel(failure) {
  const { parse, compileScript } = require('@vue/compiler-sfc')
  const { descriptor } = parse(fs.readFileSync(path.join(src, 'components/b10/LearningPracticePanel.vue'), 'utf8'))
  const code = ts.transpileModule(compileScript(descriptor, { id: 'panel' }).content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  class MobileApiError extends Error { constructor(status) { super('failed'); this.status = status } }
  const scrolled = [], events = [], mounted = []
  const modules = {
    vue: { ...require('vue'), onMounted: (run) => mounted.push(run), onUnmounted() {}, watch() {} },
    '../AppIcon.vue': {},
    '@englishflow/api-client': { practiceOpenPath: () => '/open' },
    '../../api/client': { MobileApiError, mobileApiClient: { request: async () => { if (failure) throw new MobileApiError(failure); return { data: { assessed: false } } } } },
    '../../platform/experience': { mobileT: (key) => key },
    '../../platform/v2-foundation': { mobileI18n: { locale: 'zh-CN' } },
    '../StarArt.vue': {}, '../StarBurst.vue': {},
    '../../platform/touch': { scrollPage: (to) => scrolled.push(to) },
    '../../platform/client-id': { createClientId: (name) => name },
    '../../platform/account-clock': { localTimerEnabled: false, browserAccountClock() { throw new Error('disabled clock started') } },
    '../../stores/session': { useSessionStore: () => ({ identityRevision: 1 }) },
  }
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => { if (!(name in modules)) throw new Error(`unexpected import ${name}`); return modules[name] }, module, module.exports)
  module.exports.default.setup({ kind: 'vocabulary', targetId: 'next' }, { expose() {}, emit: (name) => events.push(name) })
  mounted.forEach((run) => run())
  await new Promise((resolve) => setTimeout(resolve, 0))
  return { scrolled, events }
}

test('a question opened from a long list starts at the top of the page', async () => {
  assert.deepEqual(await openPanel(), { scrolled: [{ scrollTop: 0 }], events: [] })
})

test('the panel tells the page when nothing is due, and a failed read is not taken for that', async () => {
  assert.deepEqual((await openPanel(404)).events, ['empty'])
  assert.deepEqual((await openPanel(503)).events, [])
})

test('a question takes the place of the list it was opened from, and vocabulary review opens by itself', () => {
  const page = (name) => fs.readFileSync(path.join(src, `pages/${name}/${name}.vue`), 'utf8')
  assert.match(page('b10-report'), /<LearningPracticePanel v-if="repairing"[\s\S]{0,260}?\/>\s*<template v-else>/)
  assert.match(page('today'), /<LearningPracticePanel v-if="practiceTaskId"[\s\S]{0,1200}?<\/LearningPracticePanel>\s*<template v-else>/)
  assert.match(page('b2-vocabulary'), /watch\(onlyVerifiedReview, \(only\) => \{ if \(only && !nothingDue\.value\) gradedReview\.value = true \}, \{ immediate: true \}\)/)
})

test('the last question of the day leads on to the daily report, or to the next task while one is open', () => {
  const today = fs.readFileSync(path.join(src, 'pages/today/today.vue'), 'utf8')
  assert.match(today, /#finished>\s*<button v-if="launchTask"[\s\S]{0,200}?viewTask\(launchTask\)[\s\S]{0,300}?<button v-else[\s\S]{0,200}?b10-report\?view=daily/)
  const panel = fs.readFileSync(path.join(src, 'components/b10/LearningPracticePanel.vue'), 'utf8')
  assert.match(panel, /v-if="hasNext"[\s\S]{0,260}?<slot v-else name="finished" \/>/)
})

test('an address the H5 router does not know leads to Home', () => {
  const code = files.find(({ name }) => name === 'auth/navigation.ts').text
  const part = (name) => code.slice(code.indexOf(`export function ${name}`), code.indexOf('\n}', code.indexOf(`export function ${name}`)) + 2).replace('export ', '')
  const js = ts.transpileModule(`const HOME_PATH = '/pages/home/home'\n${part('normalizeMobilePagePath')}\n${part('homeWhenUnknown')}\nhomeWhenUnknown`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const homeWhenUnknown = (0, eval)(`(() => { ${js.replace(/homeWhenUnknown;?\s*$/, 'return homeWhenUnknown')} })()`)
  const routes = [{ path: '/', alias: '/pages/home/home' }, { path: '/pages/learn/learn' }]
  for (const known of ['', '#/', '#/pages/home/home', '#/pages/learn/learn?tab=word']) assert.equal(homeWhenUnknown(known, routes), null, known)
  for (const unknown of ['#/pages/nope/nope', '#/pages/learn', '#nope']) assert.equal(homeWhenUnknown(unknown, routes), '#/', unknown)
  // Without a page list nothing is moved.
  assert.equal(homeWhenUnknown('#/pages/nope/nope', []), null)
  assert.match(fs.readFileSync(path.join(src, 'main.ts'), 'utf8'), /#ifdef H5[\s\S]*homeWhenUnknown\(window\.location\.hash, routes\)/)
})

test('nothing links to the old practice hub, which only repeated the practice tab', () => {
  assert.deepEqual(found(/\/pages\/practice\/practice/g, (name) => closed(name) || name === 'domain/first-release.ts' || name === 'pages/practice/practice.vue'), {})
})
