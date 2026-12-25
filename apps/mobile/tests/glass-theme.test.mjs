import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
function load(relative, modules = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => modules[name], module, module.exports)
  return module.exports
}
const palette = load('packages/design-tokens/src/palette.ts')
const { mobileExperienceVariables, mobileFlatGlassVariables } = load('packages/design-tokens/src/mobile.ts', { './palette': palette })

const parse = (value) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1)
  const rgba = /^rgba?\(([^)]+)\)$/.exec(value)
  assert.ok(rgba, `a plain colour: ${value}`)
  const [r, g, b, a = 1] = rgba[1].split(',').map(Number)
  return [r, g, b, a]
}
const over = (top, bottom) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1)
const light = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }

for (const theme of ['light', 'dark']) {
  test(`${theme}: text on every glass surface keeps 4.5:1, with and without the low quality fallback`, () => {
    for (const vars of [mobileExperienceVariables(theme), { ...mobileExperienceVariables(theme), ...mobileFlatGlassVariables(theme) }]) {
      const page = parse(vars['--ios-bg'])
      for (const surface of ['--ios-bg', '--ios-card', '--ios-sheet', '--ios-control', '--ios-chrome']) {
        const base = over(parse(vars[surface]), page)
        for (const ink of ['--yx-text-primary', '--yx-text-secondary', '--ios-accent']) {
          const ratio = contrast(parse(vars[ink]), base)
          assert.ok(ratio >= 4.5, `${ink} on ${surface}: ${ratio.toFixed(2)}`)
        }
      }
      for (const stop of vars['--ios-accent-fill'].match(/#[0-9a-f]{6}/gi)) assert.ok(contrast(parse(vars['--ios-on-accent']), parse(stop)) >= 4, `button label on ${stop}`)
    }
  })
}

test('high contrast has no blur, shadow or backdrop, and low quality has no blur', () => {
  const strong = mobileExperienceVariables('high-contrast')
  for (const key of ['--ios-material', '--ios-mesh', '--ios-shadow', '--ios-float']) assert.equal(strong[key], 'none', key)
  assert.deepEqual(mobileFlatGlassVariables('high-contrast'), {})
  for (const theme of ['light', 'dark']) assert.equal(mobileFlatGlassVariables(theme)['--ios-material'], 'none')
})

test('the auto-injected stylesheet stays empty so shared rules are not copied into every page', () => {
  const injected = fs.readFileSync(path.join(root, 'apps/mobile/src/uni.scss'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(injected, /\{/)
})
