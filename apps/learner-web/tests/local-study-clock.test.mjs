import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'

const { createStudyClock, bindStudyClock, clockState, clockStatus, clockText } =
  await import('../../../packages/domain/src/local-practice/study-clock.ts')

function timeline() {
  let now = Date.parse('2026-12-25T15:59:56.875Z')
  const state = clockState()
  const clock = createStudyClock(state, () => now)
  const advance = ms => { now += ms }
  const records = () => JSON.parse(clock.exportText()).signals
  return { state, clock, advance, records }
}

test('L15 requires an explicit foreground start and a confirmed end; repeated controls add no duplicate facts', () => {
  const { state, clock, advance, records } = timeline()
  clock.start(false)
  clock.tick()
  clock.pause()
  clock.resume()
  clock.focus(true)
  clock.stop()
  assert.equal(clockStatus(state), 'idle')
  assert.equal(clock.exportText(), null)
  clock.start(true)
  clock.start(true)
  advance(9999)
  clock.tick()
  assert.equal(state.confirmedMs, 0)
  advance(1)
  clock.tick()
  clock.tick()
  assert.equal(state.confirmedMs, 10000)
  assert.equal(clock.exportText(), null)
  advance(245)
  clock.stop()
  advance(3000)
  clock.stop()
  clock.tick()
  clock.start(true)
  assert.equal(state.confirmedMs, 10245)
  assert.deepEqual(records(), [
    { sequence: 1, at: '2026-12-25T15:59:56.875Z', kind: 'START_FOREGROUND' },
    { sequence: 2, at: '2026-12-25T16:00:06.875Z', kind: 'HEARTBEAT' },
    { sequence: 3, at: '2026-12-25T16:00:07.120Z', kind: 'STOP' },
  ])
  assert.equal(clockText(state.confirmedMs), '00:00:10')
  assert.equal(clockText(3_661_500), '01:01:01')
  clock.clear()
  assert.deepEqual(state, clockState())
  assert.equal(clock.exportText(), null)
  clock.start(true)
  clock.stop()
  assert.deepEqual(records().map(s => s.sequence), [1, 2])
})

test('L15 matches StudyIntervalsTest for independent PAUSE/RESUME and BLUR/FOCUS', () => {
  const { state, clock, advance, records } = timeline()
  clock.start(true)
  advance(1000); clock.pause(); clock.pause()
  advance(1000); clock.focus(false)
  advance(1000); clock.resume()
  assert.equal(clockStatus(state), 'background')
  advance(1000); clock.focus(true)
  advance(1000); clock.focus(false); clock.focus(false)
  advance(1000); clock.pause()
  advance(1000); clock.focus(true); clock.focus(true)
  assert.equal(clockStatus(state), 'paused')
  advance(1000); clock.resume()
  advance(1000); clock.stop()
  assert.equal(state.confirmedMs, 3000)
  assert.deepEqual(records().map(s => s.kind), [
    'START_FOREGROUND', 'PAUSE', 'BLUR', 'RESUME', 'FOCUS', 'BLUR', 'PAUSE', 'FOCUS', 'RESUME', 'STOP',
  ])
})

test('L15 does not add a hidden day, invent missed heartbeats, or count negative wall-clock changes', () => {
  const { state, clock, advance, records } = timeline()
  clock.start(true)
  advance(15000); clock.tick()
  advance(15001); clock.tick()
  assert.equal(clockStatus(state), 'interrupted')
  assert.equal(state.confirmedMs, 15000)
  clock.resume()
  advance(800); clock.focus(false)
  advance(86_400_000); clock.tick()
  clock.focus(true)
  advance(-750); clock.pause()
  clock.stop()
  assert.equal(state.confirmedMs, 15800)
  const result = records()
  assert.equal(result[1].at, result[2].at)
  assert.equal(result[2].kind, 'PAUSE')
  assert.ok(result.every((s, i) => s.sequence === i + 1 && (i === 0 || s.at >= result[i - 1].at)))
})

test('L15 browser binding needs both visibility and focus; disposal unbinds and clears without saving anything', () => {
  const prior = { window: globalThis.window, document: globalThis.document }
  const win = new EventTarget(), doc = new EventTarget()
  let focused = true
  doc.hasFocus = () => focused
  doc.hidden = false
  try {
    globalThis.window = win
    globalThis.document = doc
    const state = clockState()
    const clock = bindStudyClock(state)
    clock.start()
    win.dispatchEvent(new Event('blur'))
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    win.dispatchEvent(new Event('focus'))
    assert.equal(clockStatus(state), 'background')
    focused = false
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(clockStatus(state), 'background')
    focused = true
    win.dispatchEvent(new Event('focus'))
    assert.equal(clockStatus(state), 'running')
    win.dispatchEvent(new Event('pagehide'))
    assert.equal(clockStatus(state), 'background')
    win.dispatchEvent(new Event('pageshow'))
    assert.equal(clockStatus(state), 'running')
    clock.dispose()
    assert.deepEqual(state, clockState())
    clock.download()
    assert.equal(state.downloadFailed, false)
  } finally {
    for (const [name, original] of Object.entries(prior)) {
      if (original === undefined) delete globalThis[name]
      else globalThis[name] = original
    }
  }
})
