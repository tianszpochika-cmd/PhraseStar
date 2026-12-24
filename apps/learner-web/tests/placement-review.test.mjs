import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const root = join(import.meta.dirname, '..', '..', '..')
async function load(path) {
  const source = await readFile(join(root, path), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}
const { parsePlacementReview, placementExplanation } = await load('apps/learner-web/src/domain/placement-review.ts')
const { placementReviewText } = await load('packages/i18n/src/placement-review.ts')

const item = (sequence, extra = {}) => ({
  sequence, stem: `Stem ${sequence}`, options: [{ optionId: 'a', label: 'goes' }, { optionId: 'b', label: 'go' }],
  outcome: 'ZERO', selectedOptionId: 'b', answerOptionId: 'a', explanation: { 'zh-CN': '讲解', 'en-US': 'Why' }, ...extra,
})
const report = (items, status = 'READY') => ({ reportId: 'rpt_1', review: { status, items } })
const ten = (extra) => Array.from({ length: 10 }, (_, index) => item(index + 1, index === 0 ? extra : {}))

test('a finished report becomes ten explained questions', () => {
  const items = parsePlacementReview(report(ten({ outcome: 'FULL', selectedOptionId: 'a' })))
  assert.equal(items.length, 10)
  assert.deepEqual(items[0], { sequence: 1, stem: 'Stem 1', correct: true, chosen: 'goes', answer: 'goes', explanation: { 'zh-CN': '讲解', 'en-US': 'Why' } })
  assert.deepEqual([items[1].correct, items[1].chosen, items[1].answer], [false, 'go', 'goes'])
  assert.equal(placementExplanation(items[0], 'en-US'), 'Why')
  assert.equal(placementExplanation(items[0], 'fr-FR'), '讲解')
})

test('an unrecorded choice and a missing explanation are stated, not guessed', () => {
  const [first] = parsePlacementReview(report(ten({ selectedOptionId: null, explanation: {} })))
  assert.equal(first.chosen, null)
  assert.equal(placementExplanation(first, 'zh-CN'), null)
})

test('an unavailable or incomplete review shows nothing instead of part of it', () => {
  for (const value of [null, {}, { review: { status: 'UNAVAILABLE' } }, report(ten(), 'UNAVAILABLE'), report(ten().slice(1)),
    report(ten({ answerOptionId: 'z' })), report(ten({ outcome: 'PARTIAL' })), report(ten({ stem: ' ' })), report(ten({ sequence: 2 }))]) {
    assert.equal(parsePlacementReview(value), null)
  }
})

test('both apps read the same rules and the same copy', async () => {
  const [web, mobile] = await Promise.all(['learner-web', 'mobile'].map((app) => readFile(join(root, `apps/${app}/src/domain/placement-review.ts`), 'utf8')))
  assert.equal(web, mobile)
  assert.deepEqual(Object.keys(placementReviewText('zh-CN')), Object.keys(placementReviewText('en-US')))
  for (const app of ['learner-web', 'mobile']) {
    const [component, api] = await Promise.all(['components/PlacementReview.vue', 'api/learner-content.ts'].map((path) => readFile(join(root, `apps/${app}/src/${path}`), 'utf8')))
    assert.match(component, /placementReviewText/)
    assert.match(api, /reports.*\?include=review/i)
  }
})

test('the seed script and the migration carry the same explanations', async () => {
  const sql = await readFile(join(root, 'services/content-service/src/main/resources/db/migration/V35__placement_item_explanations.sql'), 'utf8')
  const script = await readFile(join(root, 'scripts/database/seed-placement-bank.mjs'), 'utf8')
  const authored = [...sql.matchAll(/WHEN '([\w.]+)' THEN '(\{.*\})'/g)].map(([, code, json]) => [code, JSON.parse(json)])
  assert.equal(authored.length, 10)
  for (const [code, texts] of authored) for (const text of Object.values(texts)) {
    assert.ok(script.includes(`'${code}'`) && script.includes(JSON.stringify(text)), `${code}: ${text}`)
  }
})
