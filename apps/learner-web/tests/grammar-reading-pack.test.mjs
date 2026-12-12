import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'

function load(path) {
  const source = readFileSync(resolve(path), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(() => {
    throw new Error('grammar-reading-pack must stay dependency free')
  }, module, module.exports)
  return module.exports
}

const web = load('apps/learner-web/src/domain/grammar-reading-pack.ts')
const mobile = load('apps/mobile/src/domain/grammar-reading-pack.ts')

for (const [name, api] of [['web', web], ['mobile', mobile]]) {
  test(`${name} shows the loaded pack count or the close copy`, () => {
    assert.equal(api.packNotice('GRAMMAR', 3), '本次语法练习 3 道')
    assert.equal(api.packNotice('GRAMMAR', 1), '本次语法练习 1 道')
    assert.equal(api.packNotice('READING', 2), '本次阅读练习 2 道')
    assert.equal(api.packNotice('READING', 0), null)
    assert.equal(api.packNotice('GRAMMAR', 4, 'CLOSED_MISSING'), '这组题还没备齐，本次练习已关闭。')
    assert.equal(api.mentionsClosedMissing({ detail: 'CLOSED_MISSING' }), true)
    assert.equal(api.mentionsClosedMissing({ message: '请求失败（HTTP 409）' }), false)
    assert.equal(api.packNotice('READING', 2, '这组题还没备齐，本次练习已关闭。'), '这组题还没备齐，本次练习已关闭。')
  })
}

test('Web shows pack notices and mobile shows server items or uses the published reading handoff', () => {
  for (const path of [
    'apps/learner-web/src/pages/B3GrammarPage.vue',
    'apps/learner-web/src/pages/B3ReadingPage.vue',
  ]) {
    const source = readFileSync(resolve(path), 'utf8')
    assert.match(source, /data-pack-notice/)
    assert.match(source, /packNotice\(/)
  }
  const grammar = readFileSync(resolve('apps/mobile/src/pages/b3-grammar/b3-grammar.vue'), 'utf8')
  assert.match(grammar, /grammarSession\.value\?\.exercises \?\? \[\]/)
  assert.match(grammar, /grammarT\('exerciseProgress', \{ current: exerciseIndex \+ 1, total \}\)/)
  assert.match(grammar, /nextSession\.exercises\.length \? 'ready' : 'empty'/)
  assert.match(grammar, /status === 'empty'[^>]+>[\s\S]+?grammarT\('emptyBody'\)/)

  const reading = readFileSync(resolve('apps/mobile/src/pages/b3-reading/b3-reading.vue'), 'utf8')
  assert.match(reading, /data-action="published-practice"[\s\S]{0,600}:disabled="!practiceReady"/)
  assert.match(reading, /practiceRef: source\.practiceRef/)
  assert.match(reading, /openUniPage\(READING_PRACTICE_ENTRY_PATH\)/)
  assert.doesNotMatch(reading, /data-pack-notice|packNotice\(|\/attempts|createAssessmentSession/)
})
