import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** Faults found in the acceptance round of 2027-01-01. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')
const web = (name) => read(`apps/learner-web/src/${name}`)
const load = (name) => {
  const code = ts.transpileModule(read(name), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)(createRequire(import.meta.url), module, module.exports)
  return module.exports
}

test('the word page opens the due word by itself and only then may say that nothing is due', () => {
  const page = web('pages/VocabularyPage.vue')
  assert.match(page, /const gradedReview = ref\(!lexiconOpen\)/)
  assert.match(page, /@empty="reviewEmpty"/)
  assert.match(page, /v-else-if="nothingDue && status === 'empty'"/)
  const panel = web('components/b10/LearningPracticePanel.vue')
  assert.match(panel, /if \(state\.value === 'empty'\) emit\('empty'\)/)
})

test('a course is named by its subject, not by a language code', () => {
  const { courseSubject } = load('packages/domain/src/course-subject.ts')
  const { subjectsCopy } = load('packages/i18n/src/mobile-resources/subjects.ts')
  const name = (contentCode, contentType = 'COURSE_UNIT') => subjectsCopy(false)[courseSubject({ contentCode, contentType })]
  assert.deepEqual([name('coach.tenses'), name('first-word.a1'), name('cafe.phrases'), name('park-walk'), name('x', 'GRAMMAR'), name('x', 'NEW_KIND')], ['讲解', '单词', '单词', '阅读', '语法', '课程'])
  for (const page of ['pages/CoursesPage.vue', 'pages/HomePage.vue']) {
    assert.match(web(page), /courseSubject\(\{ contentCode: item\.contentId, contentType: item\.kind \}\)/)
    assert.doesNotMatch(web(page), /\{\{ item\.contentLocale \}\}/)
  }
})

test('the report names the last day it covers', () => {
  const page = web('pages/B2ReportPage.vue')
  assert.doesNotMatch(page, /\{\{[^}]*periodEndExclusive[^}]*\}\}/)
  const { publicReportSummary } = load('packages/i18n/src/r5.ts')
  assert.equal(publicReportSummary({ periodStart: '2026-12-28', periodEndExclusive: '2027-01-04' }, 'zh-CN').range, '2026-12-28 – 2027-01-03')
})

test('the recap offers a question that was never answered as practice, not as a retry', () => {
  for (const app of ['learner-web', 'mobile']) assert.match(read(`apps/${app}/src/components/StudyDesk.vue`), /v-if="!?state\.answers\[questionKey\(question\)\]\?\.first"/)
})

test('learners and editors do not read the words of the code base', () => {
  const pages = ['pages/OnboardingPage.vue', 'pages/EmptyPage.vue', 'pages/MessagesPage.vue', 'pages/MistakesPage.vue'].map(web).join('\n')
  const copy = ['mobile-experience.ts', 'r5.ts', 'local-grammar.ts', 'mobile-resources/verified-practice.ts', 'mobile-resources/reading-page.ts'].map((name) => read(`packages/i18n/src/${name}`)).join('\n')
  assert.doesNotMatch(pages + copy, /成人门|主列按钮|服务端摘要|写入服务端|本机合成|已发布的关联补救题|待补救|这版已发布练习/)
  const admin = ['views/AdminB12GovernanceView.vue', 'domain/it7-closure.ts'].map((name) => read(`apps/admin-web/src/${name}`)).join('\n')
  assert.doesNotMatch(admin, /写链|收口|诚实为空/)
  const { contentStatusText } = load('apps/admin-web/src/domain/content-status.ts')
  for (const code of ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED']) assert.match(contentStatusText(code), /^[\u4e00-\u9fff]+$/)
  assert.equal(contentStatusText('NEW_STATE'), 'NEW_STATE')
})

test('the set-up page does not ask for the age again on the consent step', () => {
  assert.match(web('pages/OnboardingPage.vue'), /step\.value === 'consent' && store\.onboardingResume\?\.adultGate !== 'PASSED' \? '还需要完成必要同意'/)
})
