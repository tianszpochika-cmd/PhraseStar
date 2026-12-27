/** Local editorial review. Only draft material enters the editor, never the import commands. */
type Row = Record<string, unknown>
export const maxReviewBytes = 12 * 1024 * 1024
function requireField(value: unknown): asserts value {
  if (!value) throw new Error('INVALID_REVIEW_PACKAGE')
}
function row(value: unknown): Row {
  requireField(value && typeof value === 'object' && !Array.isArray(value))
  return value as Row
}
function text(value: unknown, limit = 1200): string {
  requireField(typeof value === 'string' && value.trim() && value.length <= limit)
  return value.trim()
}
function identifier(value: unknown): string {
  const id = text(value, 150)
  requireField(/^[a-z0-9][a-z0-9_.-]*$/i.test(id))
  return id
}
function list(value: unknown, max: number, min = 1): unknown[] {
  requireField(Array.isArray(value) && value.length >= min && value.length <= max)
  return value
}
function unique(ids: string[]) {
  requireField(new Set(ids).size === ids.length)
  return ids
}
function level(value: unknown) {
  requireField(value === 'A1' || value === 'A2' || value === 'B1')
  return value
}
type Block = { id: string; text: string; translation: string }
export interface ReviewQuestion {
  id: string
  stem: string
  options: { id: string; label: string }[]
  answer: string
  explanation: string
  explanationEn: string
  variants: string[]
  evidence?: Block
  transcript?: string
  model?: string
  unmeasured: boolean
}

function questions(input: unknown, ownerLevel: string, blocks?: Map<string, Block>, wordBlock?: Block): ReviewQuestion[] {
  const placement = !blocks
  const result = list(input, 50).map(raw => {
    const q = row(raw)
    requireField(q.level === ownerLevel)
    if (placement) requireField(q.status === (q.dimension === 'LISTENING' ? 'UNMEASURED' : 'DRAFT'))
    else requireField(q.version === 1)
    const options = list(q.options, 8, 2).map(raw => {
      const opt = row(raw)
      return { id: identifier(opt.optionId), label: text(opt.label) }
    })
    const answer = identifier(row(q.answerRule).correctOption)
    requireField(unique(options.map(o => o.id)).includes(answer))
    unique(options.map(o => o.label))
    const evidence = q.evidenceBlockId ? blocks?.get(identifier(q.evidenceBlockId)) : wordBlock
    if (q.evidenceBlockId) requireField(evidence)
    const unmeasured = placement && q.status === 'UNMEASURED'
    return {
      id: identifier(q.id), stem: text(q.stem), options, answer, evidence, unmeasured,
      explanation: text(placement ? row(q.explanation)['zh-CN'] : q.explanation),
      explanationEn: placement ? text(row(q.explanation)['en-US']) : '',
      variants: placement ? [] : unique(list(q.variantIds, 10, 2).map(identifier)),
      transcript: unmeasured ? text(q.transcript) : undefined,
      model: q.model ? text(q.model) : undefined,
    }
  })
  const ids = unique(result.map(q => q.id))
  for (const q of result) requireField(q.variants.every(id => id !== q.id && ids.includes(id)))
  return result
}

function lesson(input: unknown) {
  const content = row(input)
  requireField(content.status === 'draft' && content.version === 1)
  const grade = level(content.level)
  const article = row(content.article), grammar = row(content.grammar)
  const blocks = list(article.blocks, 60).map(value => {
    const b = row(value)
    return { id: identifier(b.blockId), text: text(b.text, 5000), translation: text(b.translation, 5000) }
  })
  const byId = new Map(blocks.map(b => [b.id, b]))
  requireField(byId.size === blocks.length)
  const words = list(content.words, 30).map(value => {
    const w = row(value)
    const evidence = byId.get(identifier(w.blockId))
    requireField(evidence)
    return {
      headword: text(w.headword), meaning: text(w.meaningCn), phrase: text(w.phrase), translation: text(w.translation),
      questions: questions(w.questions, grade, byId, evidence),
    }
  })
  const reading = questions(article.reading, grade, byId)
  requireField(reading.every(q => q.evidence))
  return {
    id: identifier(content.id), level: grade, title: text(content.title), goal: text(content.goal),
    production: text(content.production), prerequisites: unique(list(content.prerequisites, 100, 0).map(identifier)),
    words, blocks, reading, grammar: {
      topic: text(grammar.topic), rule: text(grammar.rule), error: text(grammar.error),
      questions: questions(grammar.questions, grade, byId),
    },
  }
}
export function parseReview(raw: string) {
  requireField(raw.length <= maxReviewBytes && new TextEncoder().encode(raw).length <= maxReviewBytes)
  const book = row(row(JSON.parse(raw)).curriculum)
  const meta = row(book.provenance)
  requireField(book.version === 1 && meta.status === 'draft' && meta.allowsLearning === false
    && meta.review === 'PENDING' && meta.licenseCode === 'PENDING-REVIEW'
    && meta.sourceCode === 'LOCAL-EN-EDITORIAL-V1' && meta.reviewer === null
    && Array.isArray(meta.media) && !meta.media.length && !Object.hasOwn(meta,'authorizationEvidenceRef'))
  const lessons = list(book.lessons, 500).map(lesson)
  const byId = new Map(lessons.map(unit => [unit.id, unit]))
  requireField(byId.size === lessons.length)
  const declared = new Set<string>()
  for (const unit of lessons) {
    requireField(unit.prerequisites.every(key => declared.has(key)))
    declared.add(unit.id)
  }
  const referenced = new Set<string>()
  const tracks = list(book.tracks, 12).map(raw => {
    const track = row(raw)
    const goal = identifier(track.goal)
    const sequence = list(track.lessonIds, 500, 0).map(identifier)
    const seen = new Set<string>()
    const levels = unique(list(track.levels, 12, 0).map(level))
    const chapters = list(track.chapters, 12, 0).map((input, chapterIndex) => {
      const chapter = row(input)
      const grade = level(chapter.level)
      requireField(chapter.version === 1 && chapter.id === goal + '.' + grade && grade === levels[chapterIndex])
      const units = list(chapter.lessons, 500).map(value => {
        const ref = row(value)
        const unit = byId.get(identifier(ref.id))
        requireField(unit && unit.level === grade && ref.version === 1 && !seen.has(unit.id)
          && sequence[seen.size] === unit.id && unit.prerequisites.every(key => seen.has(key)))
        seen.add(unit.id)
        referenced.add(unit.id)
        return unit
      })
      requireField(units.length === lessons.filter(item => item.level === grade).length)
      return { id: identifier(chapter.id), level: grade, units }
    })
    unique(chapters.map(c => c.id))
    requireField(seen.size === sequence.length && levels.length === chapters.length)
    return { goal, chapters, count: seen.size }
  })
  unique(tracks.map(t => t.goal))
  requireField(tracks.some(track => track.count > 0) && referenced.size === lessons.length)
  const placement = list(book.placement, 10).map(input => {
    const paper = row(input)
    requireField(paper.version === 1 && paper.feedback === 'AFTER_COMPLETION' && paper.calibration === 'PENDING')
    const grade = level(paper.level)
    const rows = questions(paper.questions, grade)
    requireField(rows.some(q => !q.unmeasured))
    return { id: identifier(paper.code), level: grade, questions: rows }
  })
  unique(placement.map(paper => paper.id))
  const all = [...lessons.flatMap(l => [...l.words.flatMap(w => w.questions), ...l.grammar.questions, ...l.reading]),
    ...placement.flatMap(p => p.questions)]
  unique(all.map(q => q.id))
  return {
    source: text(meta.sourceCode), revision: text(meta.prompt_version), tracks, placement,
    count: lessons.length, questions: all.length,
  }
}

// This is a round-trip format for candidate material, not a serialized UI session. The
// allowlist excludes adjacent import commands, actor facts, credentials and review decisions.
const draftKeys = (
  'curriculum version provenance tracks lessons placement sourceCode licenseCode status allowsLearning review origin ' +
  'model prompt_version input riskFlags media reviewer goal ownerGoal levels next chapters lessonIds target reason id ' +
  'level day scene title prerequisites production words grammar article skillTags steps headword pos meaningCn phrase ' +
  'translation blockId questions stem options answerRule explanation skill variantIds optionId label correctOption topic ' +
  'rule error incorrectExample fillIn accepted articleId blocks reading text itemId evidenceBlockId type wordIds ' +
  'feedbackMode source code feedback calibration dimension scoringVersion maxScore transcript audioAssetId zh-CN en-US'
).split(' ')

export function reviewCopy(raw: string) {
  parseReview(raw)
  const {curriculum} = row(JSON.parse(raw))
  const serialized = JSON.stringify({curriculum},draftKeys)
  return {serialized, book:parseReview(serialized)}
}

export interface LessonEdit {
  track: string
  chapter: string
  id: string
  position: number
  title: string
  goal: string
  prerequisites: string[]
}

export function editReviewCopy(serialized: string, edit: LessonEdit) {
  const title = edit.title.trim(), goal = edit.goal.trim()
  if (!title || !goal || title.length > 255 || goal.length > 512
      || /[\u0000-\u001f]|<[^>]+>|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]+/iu.test(title + ' ' + goal)) {
    throw new Error('INVALID_LESSON_TEXT')
  }
  // Always derive a new package. A failed edit cannot partially change another track.
  const curriculum = row(row(JSON.parse(serialized)).curriculum)
  const units = list(curriculum.lessons,500).map(row)
  const lesson = units.find(entry => entry.id === edit.id)
  const track = list(curriculum.tracks,12).map(row).find(entry => entry.goal === edit.track)
  requireField(lesson && track)
  const chapters = list(track.chapters,12).map(row)
  const chapter = chapters.find(entry => entry.id === edit.chapter)
  requireField(chapter)
  const refs = list(chapter.lessons,500)
  const from = refs.findIndex(entry => row(entry).id === edit.id)
  requireField(from >= 0 && Number.isInteger(edit.position) && edit.position >= 1 && edit.position <= refs.length)
  refs.splice(edit.position - 1,0,...refs.splice(from,1))
  track.lessonIds = chapters.flatMap(entry => list(entry.lessons,500).map(value => row(value).id))
  lesson.title = title
  lesson.goal = goal
  const goalStep = list(lesson.steps,20).map(row).find(step => step.type === 'goal')
  requireField(goalStep)
  goalStep.text = goal
  lesson.prerequisites = unique(edit.prerequisites.map(identifier))
  const next = JSON.stringify({curriculum},draftKeys)
  if (new TextEncoder().encode(next).length > maxReviewBytes) throw new Error('REVIEW_COPY_TOO_LARGE')
  return {serialized:next,book:parseReview(next)}
}

export function reviewDecision(current: ReviewQuestion, group: ReviewQuestion[], answers: Map<string, string>, placement: boolean) {
  const eligible = group.filter(q => !q.unmeasured)
  const answered = eligible.filter(q => q.options.some(o => o.id === answers.get(q.id))).length
  const selected = answers.get(current.id)
  const revealed = !current.unmeasured && (!placement || answered === eligible.length)
    && current.options.some(o => o.id === selected)
  return { answered, total: eligible.length, revealed, correct: revealed && current.answer === selected }
}
