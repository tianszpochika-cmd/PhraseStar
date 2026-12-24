import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const root = join(import.meta.dirname, '..', '..', '..')
const read = (path) => readFile(join(root, path), 'utf8')
async function load(path) {
  const { outputText } = ts.transpileModule(await read(path), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}
const { attemptReportId, parsePracticeReview, practiceReviewText, readPracticeReview } = await load('packages/api-client/src/verified-practice.ts')
const { verifiedPracticeCopy } = await load('packages/i18n/src/mobile-resources/verified-practice.ts')
const { loginFailure } = await load('apps/admin-web/src/domain/content-release.ts')

const item = (extra = {}) => ({
  itemId: 266001, stem: 'Closest to happy?', options: [{ optionId: 'a', label: 'glad' }, { optionId: 'b', label: 'angry' }],
  outcome: 'ZERO', selectedOptionId: 'b', answerOptionId: 'a', explanation: { 'zh-CN': '讲解', 'en-US': 'Why' }, ...extra,
})
const report = (extra, status = 'READY') => ({ data: { reportId: 'rpt_1', review: { status, items: [item(extra)] } } })

test('graded practice gives the choice, the answer and the reason', () => {
  const review = parsePracticeReview(report(), '266001')
  assert.deepEqual(review, { correct: false, chosen: 'angry', answer: 'glad', explanation: { 'zh-CN': '讲解', 'en-US': 'Why' } })
  assert.equal(practiceReviewText(review, verifiedPracticeCopy(false), 'zh-CN'), '回答有误 · 正确答案 glad · 讲解')
  assert.equal(practiceReviewText({ ...review, explanation: {} }, verifiedPracticeCopy(true), 'en-US'),
    'Incorrect · Correct answer glad · This question has no explanation yet.')
})

test('an incomplete or unavailable review is never shown in part', () => {
  for (const value of [null, {}, report({}, 'UNAVAILABLE'), report({ answerOptionId: 'z' }), report({ outcome: 'PARTIAL' }), report({ itemId: 9 })]) {
    assert.equal(parsePracticeReview(value, '266001'), null)
  }
})

test('the report comes from the attempt, or from the session after a reload', async () => {
  const paths = []
  const get = async (path) => { paths.push(path); return path.includes('/reports/') ? report() : { data: { reportId: 'rpt_1' } } }
  assert.equal(attemptReportId({ data: { reportId: 'rpt_1' } }), 'rpt_1')
  assert.ok(await readPracticeReview(get, 'asess_1', '266001', 'rpt_1'))
  assert.ok(await readPracticeReview(get, 'asess_1', '266001'))
  assert.deepEqual(paths, ['/assessment/reports/rpt_1?include=review', '/assessment/sessions/asess_1', '/assessment/reports/rpt_1?include=review'])
})

test('no page names a course itself, and version codes stay out of visible text', async () => {
  for (const page of ['B3GrammarPage', 'B11ListeningPage', 'B11ReadingPage', 'B3WritingPage']) {
    assert.doesNotMatch(await read(`apps/learner-web/src/pages/${page}.vue`), /DEMO-P5/)
  }
  assert.doesNotMatch(await read('apps/learner-web/src/api/b10.ts'), /DEMO-P5/)
  for (const page of ['learner-web/src/pages/TodayPage', 'learner-web/src/pages/MistakesPage', 'learner-web/src/pages/LearningLoopPage', 'mobile/src/pages/learn/learn']) {
    const source = await read(`apps/${page}.vue`)
    assert.doesNotMatch(source, /\{\{[^}]*(projectionVersion|algorithmVersion|STAGE_PROJECTION)/, page)
  }
})

test('the console tells a locked account and an outage from a wrong password', () => {
  assert.equal(loginFailure(401, 'iam.credentials.invalid'), 'loginInvalid')
  assert.equal(loginFailure(403, 'iam.account.locked'), 'loginLocked')
  assert.equal(loginFailure(429, ''), 'loginLimited')
  assert.equal(loginFailure(null, 'Failed to fetch'), 'loginUnavailable')
})
