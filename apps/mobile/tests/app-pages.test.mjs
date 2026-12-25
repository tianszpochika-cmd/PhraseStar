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
  new Function('module', 'exports', 'getCurrentPages', compiled)(module, module.exports, () => pages)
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
    assert.match(block, /padding: (calc\(\d+px \+ )?env\(safe-area-inset-top/)
  })
}
