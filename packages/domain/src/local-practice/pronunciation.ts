import type { phoneticCatalog } from './phonetics'

type Catalog = ReturnType<typeof phoneticCatalog>
type Drill = {
  pairIndex: number
  left: boolean
  choice: number | null
  voice: 'silent' | 'speaking' | 'spoken' | 'voiceUnavailable'
}
export const newDrill = (): Drill => ({pairIndex:0,left:true,choice:null,voice:'silent'})

export function pairQuestion(catalog: Catalog, state: Drill) {
  const pair = catalog?.pairs[state.pairIndex]
  if (!pair || !catalog) return null
  const left = catalog.items.find(v => v.phonemeId === pair.leftPhonemeId)
  const right = catalog.items.find(v => v.phonemeId === pair.rightPhonemeId)
  if (!left || !right) return null
  const correct = state.left ? left : right
  return {
    id:pair.pairId, word:state.left ? pair.leftWord : pair.rightWord, correct,
    options:[left,right], matched:state.choice === null ? null : state.choice === correct.phonemeId,
  }
}

/** Only a published example or pair word can enter a local English voice. Never use learner text or a cloud voice. */
export function bindPronunciation(state:Drill, catalog:() => Catalog) {
  const {speak,stop}=bindLocalVoice(state,word=>{
    const source = catalog()
    return !!source && (source.items.some(item => item.exampleWord === word)
      || source.pairs.some(pair => pair.leftWord === word || pair.rightWord === word))
  })
  function next() {
    const pairs = catalog()?.pairs
    stop()
    if (!pairs?.length) return
    const index = (state.pairIndex + 1) % pairs.length
    state.left = index === state.pairIndex ? !state.left : Math.random() < 0.5
    state.pairIndex = index
    state.choice = null
  }
  function answer(id:number) {
    const item = pairQuestion(catalog(),state)
    if (!item || state.choice !== null || !item.options.some(option => option.phonemeId === id)) return
    state.choice = id
  }
  function clear() {
    stop()
    Object.assign(state,newDrill())
  }
  return {speak,stop,next,answer,clear}
}

/** Only the caller's currently authorized word. Search queries and user input are ineligible. */
export function bindLocalVoice(state:Pick<Drill,'voice'>, allowed:(word:string)=>boolean) {
  let active: SpeechSynthesisUtterance | null = null
  function stop() {
    if (active) {
      active = null
      window.speechSynthesis.cancel()
    }
    state.voice = 'silent'
  }
  function speak(word:string) {
    stop()
    if (!allowed(word)) return
    try {
      const synth = window.speechSynthesis
      const voice = synth?.getVoices().find(candidate => candidate.localService === true && /^en(-|$)/i.test(candidate.lang))
      if (!voice) { state.voice = 'voiceUnavailable'; return }
      const utterance = new SpeechSynthesisUtterance(word)
      active = utterance
      utterance.voice = voice
      utterance.lang = voice.lang
      utterance.rate = 0.85
      function finish(result:Drill['voice']) {
        if (active !== utterance) return
        state.voice = result
        active = null
      }
      utterance.onend = () => finish('spoken')
      utterance.onerror = () => finish('voiceUnavailable')
      state.voice = 'speaking'
      synth.speak(utterance)
    } catch { active = null; state.voice = 'voiceUnavailable' }
  }
  return {speak,stop}
}
