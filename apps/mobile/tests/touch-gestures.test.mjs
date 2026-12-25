import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(appRoot, 'src/platform/touch.ts'), 'utf8')

function load(runtime = {}) {
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(() => ({ getUniRuntime: () => runtime }), module, module.exports)
  return module.exports
}
const at = (x, y) => ({ clientX: x, clientY: y })
function gesture({ from, to, ms = 200, fingers = 1, left = 0, actions = ['left', 'right', 'edge'] }) {
  const ran = []
  let clock = 1000
  const swipe = load().createSwipe(() => Object.fromEntries(actions.map((name) => [name, () => ran.push(name)])), () => clock)
  swipe.start({ touches: Array.from({ length: fingers }, () => at(...from)) })
  clock += ms
  swipe.end({ touches: Array.from({ length: left }, () => at(0, 0)), changedTouches: [at(...to)] })
  return ran
}

test('a clear one-finger swipe runs the action for its direction once', () => {
  assert.deepEqual(gesture({ from: [300, 400], to: [120, 410] }), ['left'])
  assert.deepEqual(gesture({ from: [120, 400], to: [300, 390] }), ['right'])
  assert.deepEqual(gesture({ from: [10, 400], to: [200, 400] }), ['edge'])
})

test('a swipe from the left edge is left to the system when the page has no edge action', () => {
  assert.deepEqual(gesture({ from: [10, 400], to: [200, 400], actions: ['left', 'right'] }), [])
})

test('short, slanted, slow and two-finger gestures do nothing', () => {
  assert.deepEqual(gesture({ from: [300, 400], to: [250, 400] }), [], 'under the distance')
  assert.deepEqual(gesture({ from: [300, 400], to: [200, 480] }), [], 'mostly a scroll')
  assert.deepEqual(gesture({ from: [300, 400], to: [190, 400], ms: 1200 }), [], 'slow and short')
  assert.deepEqual(gesture({ from: [300, 400], to: [100, 400], fingers: 2 }), [], 'started with two fingers')
  assert.deepEqual(gesture({ from: [300, 400], to: [100, 400], left: 1 }), [], 'another finger is still down')
})

test('a slow drag that goes far still turns the page, as the page followed the finger', () => {
  assert.deepEqual(gesture({ from: [300, 400], to: [160, 400], ms: 1200 }), ['left'])
})

test('a cancelled gesture and a missing action are ignored', () => {
  const ran = []
  const swipe = load().createSwipe(() => ({ left: () => ran.push('left') }))
  swipe.start({ touches: [at(300, 400)] })
  swipe.cancel()
  swipe.end({ changedTouches: [at(100, 400)] })
  swipe.start({ touches: [at(100, 400)] })
  swipe.end({ changedTouches: [at(300, 400)] })
  swipe.end({ changedTouches: [at(100, 400)] })
  assert.deepEqual(ran, [])
})

test('a pull down closes a sheet, and only when it is mostly vertical', () => {
  assert.deepEqual(gesture({ from: [200, 500], to: [210, 640], actions: ['down'] }), ['down'])
  assert.deepEqual(gesture({ from: [200, 640], to: [210, 500], actions: ['down'] }), [], 'upwards')
  assert.deepEqual(gesture({ from: [200, 500], to: [290, 600], actions: ['down', 'right'] }), [], 'diagonal')
})

test('the click sent when a long press ends does not also open the row', () => {
  let sheet
  const { afterHold, createSwipe, openQuickActions } = load({ showActionSheet: (options) => { sheet = options } })
  const ran = []
  openQuickActions([{ label: 'A', run() {} }], true)
  afterHold(() => ran.push('click of the long press'))
  afterHold(() => ran.push('next click'))
  assert.deepEqual(ran, ['next click'])
  openQuickActions([{ label: 'A', run() {} }], true)
  sheet.fail()
  afterHold(() => ran.push('after closing'))
  openQuickActions([{ label: 'A', run() {} }], true)
  createSwipe(() => ({})).start({ touches: [at(1, 1)] })
  afterHold(() => ran.push('new touch'))
  openQuickActions([{ label: 'A', run() {} }])
  afterHold(() => ran.push('sheet from a button'))
  assert.deepEqual(ran, ['next click', 'after closing', 'new touch', 'sheet from a button'])
})

test('quick actions run only the chosen one, and closing the sheet runs none', () => {
  let sheet
  const { openQuickActions } = load({ showActionSheet: (options) => { sheet = options } })
  const ran = []
  openQuickActions([{ label: 'A', run: () => ran.push('A') }, { label: 'B', run: () => ran.push('B') }])
  assert.deepEqual(sheet.itemList, ['A', 'B'])
  sheet.fail()
  assert.deepEqual(ran, [])
  sheet.success({ tapIndex: 1 })
  assert.deepEqual(ran, ['B'])
  sheet = undefined
  openQuickActions([])
  assert.equal(sheet, undefined)
})
