/** R1-048, L17–L22. Local developer exercises, never a source of grades, XP or placement. */
export type Mode = 'listen' | 'speak' | 'sounds' | 'write' | 'exam' | 'checkpoint'
export const modes: readonly Mode[] = ['listen', 'speak', 'sounds', 'write', 'exam', 'checkpoint']
export type Paper = 'CET4' | 'CET6' | 'checkpoint'
export type Skill = 'vocabulary' | 'grammar' | 'reading'
export interface Prompt { skill: Skill; stem: string; options: string[]; reference: string }

/** Original, answer-revealing self-check sheets. These never go through the assessment API. */
export const papers: Record<Paper, Prompt[]> = {
  CET4: [
    { skill: 'grammar', stem: 'Each of the students ___ a bus pass.', options: ['have', 'has', 'are'], reference: 'has' },
    { skill: 'vocabulary', stem: 'The lecture was postponed. It will take place ___.', options: ['later', 'earlier', 'twice'], reference: 'later' },
    { skill: 'reading', stem: 'The lab closes at six, but the last admission is at five. Mia arrives at 5:20. Can she enter?', options: ['Yes', 'No', 'Only with a pass'], reference: 'No' },
    { skill: 'grammar', stem: 'By the time I arrived, the train ___.', options: ['had left', 'will leave', 'leaves'], reference: 'had left' },
  ],
  CET6: [
    { skill: 'vocabulary', stem: 'The proposed changes could mitigate the risk. What does mitigate mean?', options: ['disguise', 'measure', 'reduce'], reference: 'reduce' },
    { skill: 'grammar', stem: 'Had the data been available, we ___ the hypothesis sooner.', options: ['tested', 'would have tested', 'would test'], reference: 'would have tested' },
    { skill: 'reading', stem: 'Volunteers reported that the seminar helped. As no comparison group was used, what remains uncertain?', options: ['What the volunteers said', 'Whether the seminar caused the improvement', 'Whether the seminar occurred'], reference: 'Whether the seminar caused the improvement' },
    { skill: 'grammar', stem: 'Not until June ___ the discrepancy.', options: ['did we notice', 'we noticed', 'we did notice'], reference: 'did we notice' },
  ],
  checkpoint: [
    { skill: 'reading', stem: 'The notice says, “Use the west gate while the main entrance is under repair.” Which gate is still open?', options: ['East', 'West', 'Neither'], reference: 'West' },
    { skill: 'grammar', stem: 'Neither of the two rooms ___ available.', options: ['is', 'be', 'have'], reference: 'is' },
    { skill: 'vocabulary', stem: 'Please submit your report prior to the meeting. When should you submit it?', options: ['During', 'After', 'Before'], reference: 'Before' },
    { skill: 'grammar', stem: 'By next May, I ___ here for three years.', options: ['will have worked', 'am working', 'work'], reference: 'will have worked' },
  ],
}
export const writing = [
  ['Could we change the meeting time?', 'Can we reschedule the meeting?'],
  ['The park is quieter in the evening.', 'The library is busier in the afternoon.'],
  ['She goes to the library every day.'],
] as const

function words(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().replaceAll('’', "'").match(/[a-z]+(?:'[a-z]+)*/g) ?? []
}

/** Word-level comparison. Extra and missing words stay visible without shifting every later word. */
export function compareWords(entry: string, reference: string) {
  const a = words(entry.slice(0, 1000)), b = words(reference)
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? 1 + lengths[i + 1][j + 1] : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const missing: string[] = [], extra: string[] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) { i++; j++ }
    else if (j === b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1])) extra.push(a[i++])
    else missing.push(b[j++])
  }
  return { missing, extra, matches: !missing.length && !extra.length }
}

export type Review = 'again' | 'done'
type Round = { id: string; paper: Paper; order: number[]; started: number; deadline: number; answers: number[] }
type Result = Round & { submitted: number; correct: number; weak: Skill[] }
const timeLimit = 180_000
export const practiceVersion = 'local-practice-v1'

function validRound(value: unknown): value is Round {
  if (!value || typeof value !== 'object') return false
  const r = value as Round
  if (typeof r.id !== 'string' || !['CET4', 'CET6', 'checkpoint'].includes(r.paper)
      || !Number.isSafeInteger(r.started) || r.deadline !== r.started + timeLimit
      || !Array.isArray(r.order) || !Array.isArray(r.answers)) return false
  const items = papers[r.paper]
  return r.order.length === items.length && new Set(r.order).size === items.length &&
    r.answers.length === items.length && r.order.every((index, i) =>
      Number.isInteger(index) && items[index] && Number.isInteger(r.answers[i]) &&
      r.answers[i] >= -1 && r.answers[i] < items[index].options.length)
}

function review(round: Round, submitted: number): Result {
  const weak = new Set<Skill>()
  let correct = 0
  for (const [i, index] of round.order.entries()) {
    const question = papers[round.paper][index]
    if (question.reference === question.options[round.answers[i]]) correct++
    else weak.add(question.skill)
  }
  return { ...round, submitted, correct, weak: [...weak] }
}

export class PracticeSession {
  drafts = writing.map(() => '')
  reflections: Array<Review | null> = writing.map(() => null)
  round: Round | null = null
  history: Result[] = []
  now = 0
  storageFailed = false
  constructor(private readonly key: string, private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null, now = Date.now()) {
    this.now = now
    if (!storage) { this.storageFailed = true; return }
    try {
      const raw = storage.getItem(key)
      if (!raw) return
      const saved = JSON.parse(raw)
      if (saved.version !== practiceVersion) return
      this.drafts = writing.map((_, i) => typeof saved.drafts?.[i] === 'string' ? saved.drafts[i].slice(0, 1000) : '')
      this.reflections = writing.map((_, i) => ['again', 'done'].includes(saved.reflections?.[i]) ? saved.reflections[i] : null)
      if (Array.isArray(saved.history)) {
        for (const old of saved.history.slice(0, 20)) {
          if (validRound(old) && 'submitted' in old && typeof old.submitted === 'number'
              && Number.isSafeInteger(old.submitted) && !this.history.some(row => row.id === old.id)) {
            this.history.push(review(old, old.submitted))
          }
        }
      }
      if (validRound(saved.round) && !this.history.some(row => row.id === saved.round.id)) this.round = saved.round
      this.tick(now)
    } catch { this.storageFailed = true }
  }
  get seconds(): number { return this.round ? Math.max(0, Math.ceil((this.round.deadline - this.now) / 1000)) : 0 }
  get unlocked(): boolean { return this.history.some(r => r.paper !== 'checkpoint' && r.correct >= 3) }
  get latest(): Result | undefined { return this.history[0] }
  write(index: number, value: string) {
    if (!writing[index]) return
    this.drafts[index] = value.slice(0, 1000)
    this.reflections[index] = null
    this.save()
  }
  reflect(index: number, result: Review) {
    if (!this.drafts[index]?.trim()) return
    this.reflections[index] = result
    this.save()
  }
  start(paper: Paper, now = Date.now()) {
    if (this.round || (paper === 'checkpoint' && !this.unlocked)) return
    const order = papers[paper].map((_, index) => index)
    for (let i = order.length - 1; i > 0; --i) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[order[i], order[j]] = [order[j], order[i]]
    }
    this.now = now
    this.round = { id: crypto.randomUUID(), paper, order, started: now, deadline: now + timeLimit, answers: order.map(() => -1) }
    this.save()
  }
  choose(index: number, answer: number, now = Date.now()) {
    this.tick(now)
    const r = this.round
    if (!r || !Number.isInteger(answer) || !papers[r.paper][r.order[index]]?.options[answer]) return
    r.answers[index] = answer
    this.save()
  }
  tick(now = Date.now()) {
    this.now = Math.max(this.now, now)
    if (this.round && (this.now >= this.round.deadline || now < this.round.started)) this.submit(this.now)
  }
  submit(now = Date.now()) {
    const r = this.round
    if (!r) return
    this.round = null
    this.history = [review(r, Math.min(now, r.deadline)), ...this.history].slice(0, 20)
    this.save()
  }
  clear() {
    this.drafts = writing.map(() => '')
    this.reflections = writing.map(() => null)
    this.round = null
    this.history = []
    try { this.storage?.removeItem(this.key) } catch { this.storageFailed = true }
  }
  private save() {
    try {
      const { drafts, reflections, round, history } = this
      this.storage?.setItem(this.key, JSON.stringify({ version: practiceVersion, drafts, reflections, round, history }))
    } catch { this.storageFailed = true }
  }
}
