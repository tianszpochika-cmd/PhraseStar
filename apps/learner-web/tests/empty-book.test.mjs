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
    throw new Error('mistake-book must stay dependency free')
  }, module, module.exports)
  return module.exports
}

for (const [name, path] of [
  ['web', 'apps/learner-web/src/domain/mistake-book.ts'],
  ['mobile', 'apps/mobile/src/domain/mistake-book.ts'],
]) {
  const api = load(path)
  test(`${name} separates an empty book and keeps one remediation`, () => {
    assert.equal(api.emptyBook(0, 0).status, 'NOT_PRACTICED')
    assert.equal(api.emptyBook(0, 0).copy, '还没有开始练习')
    assert.equal(api.emptyBook(2, 0).copy, '这次练习都答对了')
    assert.equal(api.emptyBook(0, 0, true).copy, '错题本暂时没有读出来')
    assert.equal(api.emptyBook(1, 1).projectionVersion, 'IT4-MISTAKE-1')
    assert.equal(api.sameRemediation('41', 41), true)
    assert.equal(api.sameRemediation('41', '42'), false)
  })
}

test('both mistake surfaces render their owner projection, empty state, and remediation references', () => {
  const web = readFileSync(resolve('apps/learner-web/src/pages/MistakesPage.vue'), 'utf8')
  const mobile = readFileSync(resolve('apps/mobile/src/pages/b10-report/b10-report.vue'), 'utf8')
  for (const source of [web, mobile]) {
    assert.match(source, /data-empty-book/)
    assert.match(source, /data-projection-version/)
    assert.match(source, /data-remediation/)
  }
  assert.match(web, /serverEmptyCopy\.value \|\| emptyBook\(/)
  assert.match(web, /book\.projectionVersion \|\| PROJECTION_VERSION/)
  assert.match(web, /mistakes\.value\.find\(\(item\) => item\.remediationId\)/)
  assert.match(mobile, /data-projection-version="store\.projectionVersion"/)
  assert.match(mobile, /data-empty-book>\{\{ reportT\(mistakeBookEmptyTitle\(store\.emptyStatus\)\)/)
  assert.match(mobile, /data-remediation="mistake\.remediationId \?\? null"/)
  const mobileStore = readFileSync(resolve('apps/mobile/src/stores/b10-learning.ts'), 'utf8')
  assert.match(mobileStore, /listMistakeBook\(context\(\)\)[\s\S]{0,180}emptyStatus\.value = remote\.emptyStatus/)
})
