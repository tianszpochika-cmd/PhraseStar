import { createMedia, lines, mediaState } from './media'
import { phoneticCatalog, syntheticPhonetics } from './phonetics'
import { skillsRoute } from './account'
import { bindPronunciation, newDrill } from './pronunciation'
import { bindStudyClock, clockState } from './study-clock'
import { PracticeSession, compareWords, practiceVersion, type Mode, writing } from './study'

export function initialPractice(subject: string, section: string) {
  if (!subject.trim()) throw new Error('Missing local practice owner')
  let storage: Storage | null = null
  try { storage = window.sessionStorage } catch { /* Browser may disable local storage. */ }
  return {
    mode: (section === 'speaking' ? 'speak' : section === 'writing' ? 'write' : 'listen') as Mode,
    media: mediaState(), clock: clockState(), caption: false, checked: false, dictation: '', task: 0, showReference: false,
    study: new PracticeSession(practiceVersion + ':' + subject, storage),
    loading: false, sounds: null as ReturnType<typeof phoneticCatalog>, selected: 0, drill:newDrill(),
  }
}

type ViewState = Omit<ReturnType<typeof initialPractice>, 'study'> & { study: Pick<PracticeSession, keyof PracticeSession> }

/** UI wrappers pass their own observable state and authenticated API client. */
export function bindPractice(s: ViewState, read: (path: string) => Promise<unknown>, accountEnabled = () => false) {
  const media = createMedia(s.media)
  const pronunciation = bindPronunciation(s.drill,() => s.sounds)
  const clock = bindStudyClock(s.clock)
  let disposed = false, request = 0
  const tick = () => {
    clock.tick()
    if (s.study.round) s.study.tick()
  }
  const visibility = () => {
    if (document.hidden) { media.suspend(); pronunciation.stop() }
    tick()
  }
  document.addEventListener('visibilitychange', visibility)
  const timer = window.setInterval(tick, 500)
  async function catalog() {
    const generation = ++request
    s.loading = true
    pronunciation.clear()
    s.sounds = null
    try {
      const local = accountEnabled()
      const entries = await read(local ? skillsRoute + '?include=phonetics'
        : '/phonetics/catalog?setCode=EN_48_PHASE1&contentLocale=en-US')
      const pairs = local ? null : await read('/phonetics/minimal-pairs?contentLocale=en-US').catch(() => null)
      if (!disposed && generation === request && accountEnabled() === local) {
        s.sounds = local ? syntheticPhonetics(entries) : phoneticCatalog(entries, pairs)
        s.selected = 0
      }
    } catch { if (!disposed && generation === request) s.sounds = null }
    finally { if (!disposed && generation === request) s.loading = false }
  }
  function switchMode(mode: Mode) {
    if (mode === s.mode) return
    pronunciation.stop()
    media.suspend()
    media.erase()
    s.mode = mode
    if (mode === 'sounds' && !s.loading) void catalog()
  }
  function choose(index: number) {
    s.checked = s.caption = false
    s.dictation = ''
    media.choose(index)
  }
  function dispose() {
    disposed = true
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', visibility)
    clock.dispose()
    media.dispose()
    pronunciation.stop()
  }
  function reset() {
    pronunciation.clear()
    clock.clear()
    media.suspend()
    media.erase()
    s.study.clear()
    s.showReference = false
    s.checked = false
    s.dictation = ''
  }
  function grade() { return compareWords(s.dictation, lines[s.media.index]) }
  function matches() { return writing[s.task].some(example => compareWords(s.study.drafts[s.task], example).matches) }
  return { clock, media, pronunciation, switchMode, choose, catalog, dispose, reset, grade, matches }
}
