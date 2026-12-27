import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
import { buildCurriculum } from '../../../scripts/content/local-curriculum.mjs'

const { parseReview, reviewDecision, maxReviewBytes } = await import('../src/domain/local-curriculum.ts')
const source = buildCurriculum()
const book = parseReview(JSON.stringify({ curriculum: source, drafts: { command: 'not rendered' } }))
const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')

test('editorial preview keeps the declared chapter sequence, omits commands and resolves each reading reference', () => {
  assert.equal(book.count, source.lessons.length)
  assert.equal('drafts' in book, false)
  book.tracks.forEach((track, i) => {
    const units = track.chapters.flatMap(chapter => chapter.units)
    assert.deepEqual(units.map(u => u.id), source.tracks[i].lessonIds)
    for (const unit of units) {
      for (const q of unit.reading) {
        assert.ok(unit.blocks.includes(q.evidence))
        assert.ok(q.variants.length >= 2)
      }
      for (const word of unit.words) assert.ok(word.questions.every(q => q.evidence))
    }
  })
})

test('ordinary attempts can be retried and placement explanations wait for all measurable items', () => {
  const group = book.tracks[0].chapters[0].units[0].grammar.questions
  const q = group[0]
  const answers = new Map([[q.id, q.options.find(o => o.id !== q.answer).id]])
  assert.equal(reviewDecision(q, group, answers, false).revealed, true)
  assert.equal(reviewDecision(q, group, answers, false).correct, false)
  answers.set(q.id, q.answer)
  assert.equal(reviewDecision(q, group, answers, false).correct, true)
  const questions = book.placement[0].questions
  const active = questions.filter(q => !q.unmeasured)
  const audio = questions.find(q => q.unmeasured)
  for (const item of active) {
    assert.equal(reviewDecision(active[0], questions, answers, true).revealed, false)
    answers.set(item.id, item.answer)
  }
  assert.equal(reviewDecision(active[0], questions, answers, true).revealed, true)
  answers.set(audio.id, audio.answer)
  assert.equal(reviewDecision(audio, questions, answers, true).revealed, false)
  answers.delete(active[1].id)
  assert.equal(reviewDecision(active[0], questions, answers, true).revealed, false)
})

test('oversized, invalid, unauthorised and inconsistent candidates fail before display', () => {
  assert.throws(() => parseReview(' '.repeat(maxReviewBytes + 1)), /INVALID_REVIEW_PACKAGE/)
  assert.throws(() => parseReview('{'))
  for (const change of [
    c => { c.version = 2 },
    c => { c.provenance.allowsLearning = true },
    c => { c.provenance.status = 'published' },
    c => { c.tracks[0].chapters[0].lessons[0].version++ },
    c => { c.lessons[0].prerequisites = [c.lessons[0].id] },
    c => { c.lessons[0].article.reading[0].evidenceBlockId = 'unknown' },
    c => { c.lessons[0].grammar.questions[0].variantIds[0] = 'unknown' },
    c => { c.lessons[0].grammar.questions[0].answerRule.correctOption = 'missing' },
    c => { c.placement[0].feedback = 'IMMEDIATE' },
    c => { c.placement[0].questions.at(-1).status = 'DRAFT' },
  ]) {
    const copy = structuredClone(source)
    change(copy)
    assert.throws(() => parseReview(JSON.stringify({ curriculum: copy })), /INVALID_REVIEW_PACKAGE/)
  }
})

test('preview is development-only, scoped to the writing session, text-only and non-persistent', () => {
  const page = read('views/AdminContentView.vue')
  assert.match(page, /import.meta.env.DEV && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'/)
  assert.match(page, /LocalCurriculumPreview && session.isAuthenticated && canWrite/)
  assert.match(page, /session.can\("admin.content.write"\)/)
  assert.match(page, /:key="session.authGeneration"/)
  const component = read('components/LocalCurriculumPreview.vue')
  assert.doesNotMatch(component, /v-html|innerHTML|localStorage|indexedDB|sessionStorage|fetch\(|XMLHttpRequest|\.\.\/api\//)
  assert.match(component, /onBeforeUnmount\(discard\)/)
  assert.match(component, /run !== generation/)
})
