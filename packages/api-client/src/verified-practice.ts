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
