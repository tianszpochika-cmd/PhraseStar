/** No duplicated catalog. A missing or incomplete EN_48_PHASE1 is an unavailable state. */
export type Phoneme = {
  phonemeId: number; symbol: string; exampleWord: string; group: string
  mouthProfile: { jawOpen: number; tongueHeight: number; lipRound: number; voicing: boolean }
}
export type Pair = { pairId: number; leftWord: string; rightWord: string; leftPhonemeId: number; rightPhonemeId: number }
type Row = Record<string, unknown>
function record(value: unknown): value is Row { return typeof value === 'object' && value !== null && !Array.isArray(value) }
function nonempty(value: unknown): value is string { return typeof value === 'string' && Boolean(value.trim()) && value.length <= 100 }
function rows(body: unknown) {
  const payload = record(body) && 'data' in body ? body.data : body
  if (record(payload) && payload.setCode !== undefined && payload.setCode !== 'EN_48_PHASE1') return []
  const items = record(payload) ? payload.items : payload
  return Array.isArray(items) ? items.filter(record).filter(item => item.learnerVisible !== false
    && (item.availability === undefined || item.availability === 'PUBLISHED')) : []
}
export function phoneticCatalog(raw: unknown, rawPairs: unknown) {
  const items: Phoneme[] = []
  const pairs: Pair[] = []
  const ids = new Set<number>(), symbols = new Set<string>()
  let vowels = 0
  for (const entry of rows(raw)) {
    const { phonemeId, symbol, exampleWord, group, mouthProfile: profile } = entry
    if (typeof phonemeId !== 'number' || !Number.isSafeInteger(phonemeId) || phonemeId <= 0 || ids.has(phonemeId)
      || !nonempty(symbol) || symbols.has(symbol) || !nonempty(exampleWord) || !nonempty(group) || !record(profile)) continue
    if (group === 'MONOPHTHONG' || group === 'DIPHTHONG') vowels++
    else if (group !== 'CONSONANT' && group !== 'TEACHING_VARIANT') continue
    const { jawOpen, tongueHeight, lipRound, voicing } = profile
    if (typeof voicing !== 'boolean' || typeof jawOpen !== 'number' || typeof tongueHeight !== 'number' || typeof lipRound !== 'number'
      || ![jawOpen, tongueHeight, lipRound].every(n => n >= 0 && n <= 1)) continue
    ids.add(phonemeId)
    symbols.add(symbol)
    items.push({ phonemeId, symbol, exampleWord, group, mouthProfile: { jawOpen, tongueHeight, lipRound, voicing } })
  }
  if (items.length !== 48 || vowels !== 20 || rows(raw).length !== 48) return null
  const pairIds = new Set<number>()
  for (const entry of rows(rawPairs)) {
    const { pairId, leftWord, rightWord, leftPhonemeId, rightPhonemeId } = entry
    if (typeof pairId !== 'number' || !Number.isSafeInteger(pairId) || pairId <= 0 || pairIds.has(pairId)
      || !nonempty(leftWord) || !nonempty(rightWord) || leftWord.trim().toLowerCase() === rightWord.trim().toLowerCase()
      || typeof leftPhonemeId !== 'number'
      || typeof rightPhonemeId !== 'number' || leftPhonemeId === rightPhonemeId || !ids.has(leftPhonemeId) || !ids.has(rightPhonemeId)) continue
    pairIds.add(pairId)
    pairs.push({ pairId, leftWord, rightWord, leftPhonemeId, rightPhonemeId })
  }
  return { items, pairs }
}

/** Separate opt-in response. Never present the local sample as the public EN_48_PHASE1 catalog. */
export function syntheticPhonetics(raw:unknown) {
  if (!record(raw) || !record(raw.data) || !record(raw.data.phonetics)) return null
  const {scope,setCode,items,pairs} = raw.data.phonetics
  if (scope !== 'LOCAL_SYNTHETIC_ONLY' || setCode !== 'LOCAL_EN_48_V1'
    || !Array.isArray(items) || items.length !== 48 || !Array.isArray(pairs) || !pairs.length || pairs.length > 48) return null
  const catalog = phoneticCatalog(items,pairs)
  if (!catalog || catalog.pairs.length !== pairs.length
      || catalog.items.filter(item => item.group === 'MONOPHTHONG').length !== 12
      || catalog.items.filter(item => item.group === 'CONSONANT').length !== 24) return null
  return catalog
}
