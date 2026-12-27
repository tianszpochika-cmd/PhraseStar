import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmReview, reviewSource } from '../../../packages/domain/src/local-ai/review-source.mjs'
import { verifyReview } from '../../../scripts/dev/local-ai-proxy.mjs'

const make = () => ({
  data: { revision: 12, unlocked: true, history: [], progress: {
    serverNow: 80, exams: 1,
    skills: [{ paper: 'CET4', skill: 'grammar', total: 3, correct: 0, unanswered: 0, unclassified: 0 },
      { paper: 'CET4', skill: 'reading', total: 1, correct: 0, unanswered: 0, unclassified: 0 }],
    mistakes: [
      { paper:'CET4', question:0, skill:'grammar', wrongCount:2, due:true, nextAt:70, state:'PENDING_RETRY',
        exercise:{ stem:'never send this text' }, variantRef:'private' },
      { paper:'CET4', question:1, skill:'grammar', wrongCount:1, due:false, nextAt:90, state:'DELAY_VERIFY_D1' },
      { paper:'CET4', question:2, skill:'grammar', wrongCount:3, due:false, state:'MASTERED' },
      { paper:'CET4', question:3, skill:'reading', wrongCount:1, due:false, nextAt:110, state:'DELAY_VERIFY_D7' },
    ],
  } },
})

test('aggregate only unresolved counts, never a statement, identifier or date', () => {
  const request = confirmReview(reviewSource(make()), 15)
  assert.deepEqual(request, { task:'review', minutes:15,
    confirmation:{ source:'local-skills-v1', revision:12, confirmed:true },
    snapshot:[{point:'grammar',misses:3,pending:2,due_count:1,due:true},
      {point:'reading',misses:1,pending:1,due_count:0,due:false}] })
  const empty = make()
  empty.data.progress.mistakes = []
  assert.throws(() => confirmReview(reviewSource(empty), 5))
  for (const change of [{due:false}, {wrongCount:0}, {wrongCount:101}, {skill:'unknown'}, {question:3}]) {
    const sample = make()
    Object.assign(sample.data.progress.mistakes[0], change)
    assert.throws(() => reviewSource(sample))
  }
})

test('the proxy revalidates against the owner immediately before delivery', async () => {
  const request = confirmReview(reviewSource(make()), 15)
  const read = async () => Response.json(make())
  assert.equal(await verifyReview(request, 'beta', read, false), 200)
  assert.equal(await verifyReview(request, 'editor', read, false), 403)
  assert.equal(await verifyReview({ ...request, text:'private' }, 'alpha', read, false), 409)
  assert.equal(await verifyReview(request, 'alpha', async () => Response.json({}), false), 503)
  const different = make()
  different.data.progress.mistakes[1].nextAt = 80
  different.data.progress.mistakes[1].due = true
  assert.equal(await verifyReview(request, 'alpha', async () => Response.json(different), false), 409)
  different.data.revision++
  assert.equal(await verifyReview(request, 'alpha', async () => Response.json(different), false), 409)
  for (const status of [401,403,429,503]) {
    assert.equal(await verifyReview(request, 'beta', async () => new Response(null, {status}), false), status)
  }
})

test('production lab and signed fixture branches are disjoint', async () => {
  const fixture = { task:'review', benchmark:'positive' }
  const unexpected = async () => { throw new Error('No account data expected') }
  assert.equal(await verifyReview(fixture, 'beta', unexpected, false), 403)
  assert.equal(await verifyReview(fixture, 'alpha', unexpected, true), 403)
  assert.equal(await verifyReview(fixture, 'beta', unexpected, true), 200)
  assert.equal(await verifyReview({...fixture, snapshot:[]}, 'beta', unexpected, true), 403)
  assert.equal(await verifyReview(confirmReview(reviewSource(make()), 15), 'beta', unexpected, true), 403)
})
