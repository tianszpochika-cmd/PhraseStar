/** L15. One volatile session, one sequence, no account, content, media or form state. */
type Kind = 'START_FOREGROUND' | 'HEARTBEAT' | 'PAUSE' | 'RESUME' | 'BLUR' | 'FOCUS' | 'STOP'
type Signal = { sequence: number; at: string; kind: Kind }
type Phase = 'idle' | 'running' | 'paused' | 'ended'
export function clockState() {
  return { phase: 'idle' as Phase, focused: false, confirmedMs: 0, interrupted: false, downloadFailed: false }
}
type State = ReturnType<typeof clockState>

const period = 10_000
const maxGap = 15_000

/** Match StudyIntervals.confirmed: credit the window preceding a signal only when both gates were open. */
export function createStudyClock(state: State, now = Date.now) {
  const signals: Signal[] = []
  let last = 0
  const active = () => state.phase === 'running' || state.phase === 'paused'
  const counting = () => state.phase === 'running' && state.focused
  function emit(kind: Kind, at: number) {
    signals.push({ sequence: signals.length + 1, at: new Date(at).toISOString(), kind })
    if (counting()) state.confirmedMs += at - last
    last = at
  }
  function timestamp() {
    const at = Math.max(last, now())
    // A suspended computer may deliver no blur event. Close at the last
    // confirmed instant, never credit a guessed interval or invent heartbeats.
    if (counting() && at - last > maxGap) {
      emit('PAUSE', last)
      state.phase = 'paused'
      state.interrupted = true
    }
    return at
  }
  function start(foreground: boolean) {
    if (state.phase !== 'idle' || !foreground) return
    emit('START_FOREGROUND', timestamp())
    state.focused = true
    state.phase = 'running'
  }
  function focus(foreground: boolean) {
    if (!active() || foreground === state.focused) return
    emit(foreground ? 'FOCUS' : 'BLUR', timestamp())
    state.focused = foreground
  }
  function pause() {
    if (state.phase !== 'running') return
    const at = timestamp()
    if (state.phase === 'running') emit('PAUSE', at)
    state.phase = 'paused'
  }
  function resume() {
    if (state.phase !== 'paused') return
    emit('RESUME', timestamp())
    state.interrupted = false
    state.phase = 'running'
  }
  function tick() {
    if (!counting()) return
    const at = timestamp()
    if (counting() && at - last >= period) emit('HEARTBEAT', at)
  }
  function stop() {
    if (!active()) return
    emit('STOP', timestamp())
    state.phase = 'ended'
    state.interrupted = false
  }
  function clear() {
    last = 0
    signals.length = 0
    Object.assign(state, clockState())
  }
  function exportText(): string | null {
    if (state.phase !== 'ended') return null
    return JSON.stringify({ version: 1, signals })
  }
  return { start, focus, pause, resume, tick, stop, clear, exportText }
}

export function clockText(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
}

export function clockStatus(state: State) {
  if (state.interrupted) return 'interrupted'
  if (state.phase === 'running' && !state.focused) return 'background'
  return state.phase
}

export function bindStudyClock(state: State) {
  const clock = createStudyClock(state)
  const foreground = () => !document.hidden && document.hasFocus()
  const blurred = () => clock.focus(false)
  const sync = () => clock.focus(foreground())
  window.addEventListener('blur', blurred)
  window.addEventListener('focus', sync)
  window.addEventListener('pagehide', blurred)
  window.addEventListener('pageshow', sync)
  document.addEventListener('visibilitychange', sync)
  function tick() {
    if (state.phase !== 'running') return
    if (!foreground()) blurred()
    clock.tick()
  }
  function download() {
    const data = clock.exportText()
    if (!data) return
    state.downloadFailed = false
    let url: string | undefined
    try {
      url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
      const link = document.createElement('a')
      link.download = 'local-study-time.json'
      link.href = url
      link.click()
    } catch { state.downloadFailed = true }
    finally {
      if (url) {
        const objectUrl = url
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
      }
    }
  }
  function dispose() {
    window.removeEventListener('blur', blurred)
    window.removeEventListener('focus', sync)
    window.removeEventListener('pagehide', blurred)
    window.removeEventListener('pageshow', sync)
    document.removeEventListener('visibilitychange', sync)
    clock.clear()
  }
  return { start: () => clock.start(foreground()), pause: clock.pause, resume: clock.resume,
    stop: clock.stop, clear: clock.clear, tick, dispose, download }
}
