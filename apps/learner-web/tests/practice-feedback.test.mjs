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
    throw new Error('practice-loop must stay dependency free')
  }, module, module.exports)
  return module.exports
}

const web = load('apps/learner-web/src/domain/practice-loop.ts')
const mobile = load('apps/mobile/src/domain/practice-loop.ts')

for (const [name, api] of [['web', web], ['mobile', mobile]]) {
  test(`${name} puts the saved receipt before the words and the next question`, () => {
    const view = api.practiceFeedback({ scoreBucket: 'FULL', received: 1, total: 3 })
    assert.deepEqual(Object.keys(view), ['savedReceipt', 'feedbackText', 'nextQuestion'])
    assert.equal(view.savedReceipt, '已保存')
    assert.equal(view.feedbackText, '正确')
    assert.equal(view.nextQuestion, '下一题：第 2 题')
    const again = api.practiceFeedback({ scoreBucket: 'ZERO', received: 3, total: 3 })
    assert.equal(again.feedbackText, '需要再练')
    assert.equal(again.nextQuestion, '本次练习已完成')
    assert.equal(api.practiceFeedback(null), null)
  })
}

test('answer surfaces render every saved receipt before feedback and the next question', () => {
  // Mobile reading opens the published session in b2-practice, which renders both active and finished receipts.
  const order = ['data-save-receipt', 'data-feedback-text', 'data-next-question']
  for (const path of [
    'apps/learner-web/src/pages/B3GrammarPage.vue',
    'apps/learner-web/src/pages/B3ReadingPage.vue',
    'apps/learner-web/src/pages/TodayPage.vue',
    'apps/mobile/src/pages/b2-practice/b2-practice.vue',
    'apps/mobile/src/components/b10/B10FeedbackCard.vue',
  ]) {
    const source = readFileSync(resolve(path), 'utf8')
    const markers = source.match(/data-(?:save-receipt|feedback-text|next-question)\b/g) ?? []
    assert.ok(markers.length && markers.length % order.length === 0, path)
    for (let index = 0; index < markers.length; index += order.length) {
      assert.deepEqual(markers.slice(index, index + order.length), order, path)
    }
  }
})
