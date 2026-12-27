import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'

const { PracticeSession, compareWords, writing, papers } = await import('../../../packages/domain/src/local-practice/study.ts')
const { phoneticCatalog } = await import('../../../packages/domain/src/local-practice/phonetics.ts')
const { localPracticeCopy } = await import('../../../packages/i18n/src/local-practice.ts')

function memory() {
  const data = new Map()
  return {
    setItem: (key, value) => data.set(key, value),
    getItem: key => data.get(key) ?? null,
    removeItem: key => data.delete(key),
  }
}

function answer(s, count) {
  const paper = papers[s.round.paper]
  for (let index = 0; index < count; index++) {
    const item = paper[s.round.order[index]]
    s.choose(index, item.options.indexOf(item.reference), 1100)
  }
}

test('the two local entries require dev mode, explicit environment activation, loopback and learning eligibility', () => {
  for (const path of ['../src/pages/NotOpenPage.vue', '../../mobile/src/pages/not-open/not-open.vue']) {
    const page = readFileSync(new URL(path, import.meta.url), 'utf8')
    assert.match(page, /import.meta.env.DEV && import.meta.env.VITE_LOCAL_PRACTICE === '1'/)
    assert.match(page, /window.location.hostname === '127.0.0.1'/)
    assert.match(page, /localPractice === '1'/)
    assert.match(page, /session.isLearningReady/)
    assert.match(page, /!session.learningConsentWithdrawn/)
    assert.match(page, /!session.deletionPending/)
  }
  assert.deepEqual(Object.keys(localPracticeCopy('zh-CN')).sort(), Object.keys(localPracticeCopy('en-US')).sort())
})

test('dictation aligns a missed word and an extra word without penalising the rest of the line', () => {
  assert.deepEqual(compareWords('Could we our meeting now?', 'Could we move our meeting?'),
    { missing: ['move'], extra: ['now'], matches: false })
  assert.equal(compareWords('It’s SUNNY!', "It's sunny.").matches, true)
  assert.equal(compareWords('', 'One').matches, false)
})

test('writing accepts multiple examples and retains an offline draft only in the matching scope', () => {
  const store = memory()
  const s = new PracticeSession('a', store)
  for (const example of writing[0]) assert.equal(writing[0].some(rule => compareWords(example.toUpperCase(), rule).matches), true)
  s.write(1, 'An original sentence.')
  s.reflect(1, 'again')
  assert.equal(new PracticeSession('b', store).drafts[1], '')
  const next = new PracticeSession('a', store)
  assert.equal(next.drafts[1], 'An original sentence.')
  assert.equal(next.reflections[1], 'again')
  next.write(1, 'Revised.')
  assert.equal(next.reflections[1], null)
  next.clear()
  assert.equal(new PracticeSession('a', store).drafts[1], '')
  assert.equal(new PracticeSession('b', null).storageFailed, true)
})

test('the same attempt survives a reload, expires without pausing and cannot be submitted twice', () => {
  const store = memory()
  const s = new PracticeSession('a', store, 1000)
  s.start('CET4', 1000)
  answer(s, 2)
  const resumed = new PracticeSession('a', store, 61_000)
  assert.equal(resumed.seconds, 120)
  assert.deepEqual(resumed.round, s.round)
  const timeout = new PracticeSession('a', store, 181_001)
  assert.equal(timeout.round, null)
  timeout.submit()
  timeout.choose(3, 1)
  assert.equal(timeout.history.length, 1)
  assert.equal(timeout.latest.correct, 2)
  assert.equal(timeout.latest.submitted, 181_000)
  assert.ok(timeout.latest.weak.length > 0)
  assert.equal(new PracticeSession('a', store, 181_010).history.length, 1)
})

test('three correct responses unlock a separate checkpoint and preserve previous attempts', () => {
  const s = new PracticeSession('a', memory(), 1000)
  s.start('checkpoint', 1000)
  assert.equal(s.round, null)
  s.start('CET4', 1000)
  answer(s, 2)
  s.submit(1200)
  assert.equal(s.unlocked, false)
  s.start('CET6', 1000)
  answer(s, 3)
  s.submit(1200)
  assert.equal(s.unlocked, true)
  s.start('checkpoint', 1000)
  answer(s, 4)
  s.submit(1300)
  assert.deepEqual(s.history.map(row => row.correct), [4, 3, 2])
  assert.deepEqual(s.latest.weak, [])
  assert.equal(new Set(s.history.map(row => row.id)).size, 3)
})

test('phonetics consumes a complete, unique and learner-visible 20/28 manifest or fails closed', () => {
  const items = Array.from({ length: 48 }, (_, i) => ({
    phonemeId: i + 1, symbol: 'test' + i, exampleWord: 'test', learnerVisible: true,
    group: i < 12 ? 'MONOPHTHONG' : i < 20 ? 'DIPHTHONG' : i < 44 ? 'CONSONANT' : 'TEACHING_VARIANT',
    mouthProfile: { jawOpen: 0.5, tongueHeight: 0.5, lipRound: 0.5, voicing: true },
  }))
  const pair = { pairId: 1, leftWord: 'a', rightWord: 'b', leftPhonemeId: 1, rightPhonemeId: 2 }
  const ok = phoneticCatalog({ data: { setCode: 'EN_48_PHASE1', items } }, [pair, { ...pair, rightPhonemeId: 81 }])
  assert.equal(ok.items.length, 48)
  assert.equal(ok.pairs.length, 1)
  for (const fault of [{ group: 'CONSONANT' }, { learnerVisible: false }, { availability: 'DRAFT' },
    { symbol: 'test1' }, { phonemeId: 2 }, { mouthProfile: null }]) {
    assert.equal(phoneticCatalog([{ ...items[0], ...fault }, ...items.slice(1)], []), null)
  }
  assert.equal(phoneticCatalog({ data: { setCode: 'other', items } }, []), null)
  assert.equal(phoneticCatalog(items.slice(0, 47), []), null)
})
