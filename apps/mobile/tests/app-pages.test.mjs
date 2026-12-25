import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

const appRoot = path.resolve(import.meta.dirname, '..')
const read = (file) => fs.readFileSync(path.join(appRoot, file), 'utf8')

function loadTheme(pages) {
  const compiled = ts.transpileModule(read('src/platform/app-page-theme.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', 'getCurrentPages', 'require', compiled)(module, module.exports, () => pages, () => ({ MOBILE_TABS: [{ path: '/pages/home/home' }, { path: '/pages/learn/learn' }] }))
  return module.exports
}
function page() {
  const root = { dataset: {}, style: { values: {}, setProperty(name, value) { this.values[name] = value } } }
  return { root, $getAppWebview: () => ({ evalJS: (script) => vm.runInNewContext(script, { document: { documentElement: root } }) }) }
}

test('App: a theme change reaches every open page, and a new page starts with it', () => {
  const pages = [page(), page()]
  const theme = loadTheme(pages)
  theme.applyAppPageTheme('dark', { '--yx-text-primary': '#fff', '--quote': `"');\u2028` })
  for (const { root } of pages) {
    assert.equal(root.dataset.theme, 'dark')
    assert.deepEqual(root.style.values, { '--yx-text-primary': '#fff', '--quote': `"');\u2028` })
  }
  pages.push(page())
  theme.appPageThemeMixin.onLoad()
  assert.equal(pages[2].root.dataset.theme, 'dark')
})

test('App: a page that is already closing does not break the theme change', () => {
  const open = page()
  const theme = loadTheme([{ $getAppWebview: () => { throw new Error('closed') } }, { $getAppWebview: () => null }, open])
  theme.applyAppPageTheme('light', {})
  assert.equal(open.root.dataset.theme, 'light')
})

/** Web views as the App has them: `show` sits on the class, and two objects can stand for one view. */
function views() {
  const shown = []
  class View { constructor(id) { this.id = id } show(...args) { shown.push([this.id, ...args]) } evalJS() {} }
  const entry = (route, id) => ({ route, $getAppWebview: () => new View(id) })
  return { shown, View, entry }
}

test('App: a pushed page slides in once it has drawn itself, or after the limit', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { shown, View, entry } = views()
  const pages = [entry('pages/home/home', '1')]
  const { appPageThemeMixin: page } = loadTheme(pages)
  page.onLoad(); page.onShow(); page.onReady()
  new View('1').show('none')
  assert.deepEqual(shown.splice(0), [['1', 'none']], 'the first page is never held')
  pages.push(entry('pages/today/today', '2'))
  page.onLoad(); page.onShow()
  new View('2').show('pop-in', 300)
  assert.deepEqual(shown, [])
  page.onReady()
  assert.deepEqual(shown.splice(0), [['2', 'pop-in', 300]])
  pages.push(entry('pages/settings/settings', '3'))
  page.onLoad(); page.onShow()
  new View('3').show('pop-in', 300)
  t.mock.timers.tick(420)
  assert.deepEqual(shown, [['3', 'pop-in', 300]], 'a page that never gets ready still opens')
})

test('App: a new tab paints under the tab before it, and stays there when another tab was opened meanwhile', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { shown, View, entry } = views()
  const pages = [entry('pages/home/home', '1')]
  const { appPageThemeMixin: page } = loadTheme(pages)
  page.onLoad(); page.onShow(); page.onReady()
  pages[0] = entry('pages/learn/learn', '2')
  page.onLoad(); page.onShow(); page.onReady()
  new View('2').show('none', 0)
  assert.deepEqual(shown.splice(0), [['2', 'none'], ['1', 'none']])
  t.mock.timers.tick(90)
  assert.deepEqual(shown.splice(0), [['2', 'none', 0]])
  pages[0] = entry('pages/home/home', '3')
  page.onLoad(); page.onShow(); page.onReady()
  new View('3').show('none', 0)
  pages[0] = entry('pages/learn/learn', '2')
  page.onShow(); shown.length = 0
  t.mock.timers.tick(90)
  assert.deepEqual(shown, [])
})

// These pages draw their own title bar. On a phone with a notch it slid under the clock.
for (const [file, rule] of [
  ['b3-reading/b3-reading', '.reading-canvas {'],
  ['b6-platform/b6-platform', '.platform-page {'],
  ['b10-report/b10-report', '#private-report-page {'],
  ['b11-reading/b11-reading', '.reading-canvas {'],
  ['devices/devices', '.dev-shell {'],
  ['report-share/report-share', '#report-share-page {'],
  ['today/today', '.today-pad {'],
]) {
  test(`App: ${file} starts below the clock and battery`, () => {
    const source = read(`src/pages/${file}.vue`)
    const start = source.indexOf(`\n${rule}`)
    assert.notEqual(start, -1)
    const block = source.slice(start, source.indexOf('}', start))
    assert.match(block, /padding: calc\(4px \+ var\(--ios-top\)\)/)
  })
}
