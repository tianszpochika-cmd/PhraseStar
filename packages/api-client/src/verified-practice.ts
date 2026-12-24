import type { B10VerifiedPracticeAssignment } from '@englishflow/contracts'

export type VerifiedPracticeKind = 'today' | 'vocabulary' | 'repair'

export interface LatestVerifiedVocabularyReview {
  itemId: string
  scoreBucket: 'FULL' | 'ZERO'
  effectiveQuality: number
  dueAt: string
  completedAt: string
}

export function practiceOpenPath(kind: VerifiedPracticeKind, id: string): string {
  return '/learning/practice/' + kind + '/' + encodeURIComponent(id) + '/open'
}

export function practiceCompletePath(kind: VerifiedPracticeKind, id: string): string {
  const target = encodeURIComponent(id)
  return kind === 'today' ? '/learning/tasks/' + target + '/complete'
    : '/learning/practice/' + kind + '/' + target + '/complete'
}

export function practiceAnswer(assignment: B10VerifiedPracticeAssignment, optionId: string) {
  return {
    expectedStateVersion: assignment.stateVersion,
    submissionId: 'sub_' + assignment.completion.completionFactRef,
    items: [{ itemId: assignment.question.itemId, sequence: 0,
      response: { responseType: 'CHOICE', selectedOptionIds: [optionId] } }],
  }
}

export function parseLatestVocabularyReview(response: unknown): LatestVerifiedVocabularyReview | null {
  if (!response || typeof response !== 'object') return null
  const payload = 'data' in response ? response.data : response
  if (!payload || typeof payload !== 'object' || !('latestVerifiedVocabularyReview' in payload)) return null
  const value = payload.latestVerifiedVocabularyReview
  if (!value || typeof value !== 'object') return null
  const { itemId, scoreBucket, effectiveQuality, dueAt, completedAt } = value as Record<string, unknown>
  if (typeof itemId !== 'string' || !itemId || (scoreBucket !== 'FULL' && scoreBucket !== 'ZERO')
      || typeof effectiveQuality !== 'number' || !Number.isInteger(effectiveQuality) || effectiveQuality < 0 || effectiveQuality > 3
      || typeof dueAt !== 'string' || !Number.isFinite(Date.parse(dueAt))
      || typeof completedAt !== 'string' || !Number.isFinite(Date.parse(completedAt))) return null
  return { itemId, scoreBucket, effectiveQuality, dueAt, completedAt }
}

/** The learner's choice, the right option and the explanation of one graded question. */
export interface PracticeReview {
  correct: boolean
  chosen: string
  answer: string
  explanation: Readonly<Record<string, string>>
}

/**
 * Reads the explanation of a graded practice. The attempt receipt names the report;
 * a practice answered before this visit finds it on its session.
 */
export async function readPracticeReview(
  get: (path: string) => Promise<unknown>, sessionId: string, itemId: string, reportId?: string,
): Promise<PracticeReview | null> {
  const id = reportId || field(field(await get('/assessment/sessions/' + encodeURIComponent(sessionId)), 'data'), 'reportId')
  if (typeof id !== 'string' || !id) return null
  return parsePracticeReview(await get('/assessment/reports/' + encodeURIComponent(id) + '?include=review'), itemId)
}

/** Anything incomplete is null, so a page never shows part of an explanation. */
export function parsePracticeReview(response: unknown, itemId: string): PracticeReview | null {
  const review = field(field(response, 'data'), 'review')
  const items = field(review, 'items')
  if (field(review, 'status') !== 'READY' || !Array.isArray(items)) return null
  const item: unknown = items.find(entry => String(field(entry, 'itemId')) === itemId)
  const options = field(item, 'options')
  const outcome = field(item, 'outcome')
  const label = (id: unknown): unknown =>
    field(Array.isArray(options) ? options.find(option => field(option, 'optionId') === id) : null, 'label')
  const chosen = label(field(item, 'selectedOptionId'))
  const answer = label(field(item, 'answerOptionId'))
  if ((outcome !== 'FULL' && outcome !== 'ZERO') || typeof chosen !== 'string' || typeof answer !== 'string') return null
  const explanation = field(item, 'explanation')
  return {
    correct: outcome === 'FULL', chosen, answer,
    explanation: Object.fromEntries(Object.entries(explanation && typeof explanation === 'object' ? explanation : {})
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '')),
  }
}

export function practiceExplanation(review: PracticeReview, locale: string): string | null {
  return review.explanation[locale] ?? review.explanation['zh-CN'] ?? review.explanation['en-US'] ?? null
}

/** One line for pages that show feedback as text: the right answer, then why. */
export function practiceReviewText(review: PracticeReview, copy: Record<string, string>, locale: string): string {
  const why = practiceExplanation(review, locale) ?? copy.noExplanation
  return `${review.correct ? copy.correct : copy.incorrect} · ${copy.answer} ${review.answer} · ${why}`
}

/** Report id of an attempt receipt, when the server returned one. */
export function attemptReportId(response: unknown): string {
  const id = field(field(response, 'data'), 'reportId')
  return typeof id === 'string' ? id : ''
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}
