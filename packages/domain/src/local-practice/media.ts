/** Browser-only adapters for the isolated Web and H5 exercises. No recording leaves memory. */
import lines from './lines.json'

export { lines }
export const rates = [0.5, 0.75, 1, 1.25, 1.5, 2] as const
type Status = '' | 'invalidAudio' | 'micDenied' | 'recordingFailed' | 'interrupted' | 'pitchMissing' | 'playFailed'
export function mediaState() {
  return {
    index: 0, ready: false, playing: false, recording: false, asking: false, recorded: false, replaying: false,
    shadow: false, heard: false, reflected: false, recordingId: 0,
    rate: 1, loop: false, start: 0, end: 0, position: 0, status: '' as Status,
  }
}

function readPack(input: string): Blob[] {
  const pack: { version?: unknown; lines?: unknown; tracks?: unknown } = JSON.parse(input)
  if (pack.version !== 'local-listening-v1' || JSON.stringify(pack.lines) !== JSON.stringify(lines)
      || !Array.isArray(pack.tracks) || pack.tracks.length !== lines.length) throw new Error('invalid pack')
  return pack.tracks.map((track: unknown) => {
    if (typeof track !== 'string' || !track.startsWith('UklGR')) throw new Error('invalid track')
    const wav = atob(track)
    if (wav.slice(8, 12) !== 'WAVE' || wav.length <= 44) throw new Error('invalid WAV')
    return new Blob([Uint8Array.from(wav, c => c.charCodeAt(0))], { type: 'audio/wav' })
  })
}

export function createMedia(state: ReturnType<typeof mediaState>) {
  let tracks: Blob[] = []
  let audio: HTMLAudioElement | null = null, recorded: HTMLAudioElement | null = null
  let frame = 0, fileRevision = 0, recordingRevision = 0, limit = 0
  let recorder: MediaRecorder | null = null
  let disposed = false
  function release(player: HTMLAudioElement | null) {
    if (!player) return
    player.pause()
    URL.revokeObjectURL(player.src)
    player.removeAttribute('src')
  }
  function pause() {
    cancelAnimationFrame(frame)
    audio?.pause()
    recorded?.pause()
    state.playing = state.replaying = false
  }
  function stop(discard = false) {
    if (discard) recordingRevision++
    clearTimeout(limit)
    const active = recorder
    recorder = null
    if (active?.state === 'recording' || active?.state === 'paused') active.stop()
    active?.stream.getTracks().forEach(track => track.stop())
    state.recording = state.asking = false
  }
  function erase() {
    stop(true)
    release(recorded)
    recorded = null
    state.recorded = state.replaying = false
    state.heard = state.reflected = state.shadow = false
    state.recordingId = 0
  }
  function follow() {
    if (!audio || !state.playing) return
    if (audio.currentTime >= state.end || audio.ended) {
      if (!state.loop) { state.position = state.end; pause(); return }
      audio.currentTime = state.start
      if (audio.paused) void play()
    }
    state.position = audio.currentTime
    frame = requestAnimationFrame(follow)
  }
  function setRate(rate: number) {
    if (!rates.some(candidate => candidate === rate)) return
    state.rate = rate
    if (audio) {
      if ('preservesPitch' in audio) audio.preservesPitch = true
      else if (rate !== 1) state.status = 'pitchMissing'
      audio.playbackRate = rate
    }
  }
  async function play() {
    const current = audio
    if (!current || !state.ready) return
    pause()
    if (current.currentTime < state.start || current.currentTime >= state.end || current.ended) current.currentTime = state.start
    try {
      await current.play()
      if (current !== audio || current.paused) return
      state.playing = true
      cancelAnimationFrame(frame)
      follow()
    } catch {
      if (current === audio && !disposed) state.status = 'playFailed'
    }
  }
  function choose(index: number) {
    if (!lines[index] || disposed) return
    pause()
    erase()
    release(audio)
    state.index = index
    state.start = state.end = state.position = 0
    state.status = ''
    state.ready = false
    audio = null
    if (!tracks[index]) return
    const player = new Audio(URL.createObjectURL(tracks[index]))
    audio = player
    player.onloadedmetadata = () => {
      if (player !== audio || !Number.isFinite(player.duration) || player.duration <= 0) return
      state.end = player.duration
      state.ready = true
      setRate(state.rate)
    }
    player.onerror = () => {
      if (player !== audio) return
      state.ready = false
      state.status = 'invalidAudio'
      pause()
    }
  }
  function selectPack() {
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = '.json'
    const revision = ++fileRevision
    picker.onchange = async () => {
      const file = picker.files?.[0]
      if (!file) return
      try {
        if (file.size > 8_000_000) throw new Error('oversize')
        const next = readPack(await file.text())
        if (revision !== fileRevision || disposed) return
        tracks = next
        choose(state.index)
      } catch { if (revision === fileRevision && !disposed) state.status = 'invalidAudio' }
    }
    picker.click()
  }
  function mark(part: 'a' | 'b' | 'all') {
    if (!state.ready || !audio) return
    if (part === 'a' && state.position < state.end - 0.25) state.start = state.position
    if (part === 'b' && state.position > state.start + 0.25) state.end = state.position
    if (part === 'all') { state.start = state.position = audio.currentTime = 0; state.end = audio.duration }
  }
  async function record(shadow: boolean) {
    if (disposed || state.recording || state.asking || (shadow && !state.ready)) return
    pause()
    erase()
    const revision = ++recordingRevision
    state.status = ''
    state.asking = true
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (revision !== recordingRevision || disposed) { stream.getTracks().forEach(track => track.stop()); return }
      const active = new MediaRecorder(stream)
      recorder = active
      const chunks: Blob[] = []
      active.ondataavailable = event => { if (event.data.size && revision === recordingRevision) chunks.push(event.data) }
      active.onerror = () => { if (revision === recordingRevision) { erase(); state.status = 'recordingFailed' } }
      active.onstop = () => {
        if (revision !== recordingRevision) return
        stop()
        if (!chunks.length) { state.status = 'recordingFailed'; return }
        const playback = new Audio(URL.createObjectURL(new Blob(chunks, { type: active.mimeType })))
        recorded = playback
        playback.onended = () => {
          if (recorded !== playback || revision !== recordingRevision) return
          state.heard = true
          state.replaying = false
        }
        state.recordingId = revision
        state.shadow = shadow
        state.recorded = true
      }
      for (const track of stream.getTracks()) {
        track.onended = () => { if (revision === recordingRevision) { stop(true); state.status = 'interrupted' } }
      }
      active.start()
      state.asking = false
      state.recording = true
      limit = window.setTimeout(() => stop(), 60_000)
      if (shadow && audio) {
        audio.currentTime = state.start
        await play()
        if (revision === recordingRevision && !state.playing) {
          erase()
          state.status = 'playFailed'
        }
      }
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop())
      if (revision !== recordingRevision) return
      stop(true)
      state.status = error instanceof DOMException && error.name === 'NotAllowedError' ? 'micDenied' : 'recordingFailed'
    }
  }
  async function replay() {
    if (!recorded) return
    pause()
    const current = recorded
    try {
      current.currentTime = 0
      await current.play()
      if (current === recorded && !current.paused) state.replaying = true
    } catch { if (current === recorded) state.status = 'playFailed' }
  }
  function suspend() {
    pause()
    if (state.recording || state.asking) { stop(true); state.status = 'interrupted' }
  }
  function dispose() {
    disposed = true
    fileRevision++
    pause()
    erase()
    release(audio)
    audio = null
    tracks = []
  }
  return { selectPack, choose, setRate, play, mark, pause, record, stop, replay, erase, suspend, dispose }
}
