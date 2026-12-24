/** One question of a finished placement, explained by the server. */
export interface PlacementReviewItem {
  sequence: number
  stem: string
  correct: boolean
  /** Text of the option the learner chose. Null when the server has no record of one. */
  chosen: string | null
  answer: string
  explanation: Readonly<Record<string, string>>
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null

/** Reads `review` from a report. Anything incomplete is null, so a page never shows part of an explanation. */
export function parsePlacementReview(report: unknown): PlacementReviewItem[] | null {
  const review = record(record(report)?.review)
  if (review?.status !== 'READY' || !Array.isArray(review.items) || review.items.length !== 10) return null
  const items: PlacementReviewItem[] = []
  for (const [index, value] of review.items.entries()) {
    const item = record(value)
    const options = new Map((Array.isArray(item?.options) ? item.options : [])
      .map((option) => [record(option)?.optionId, record(option)?.label] as const))
    const answer = options.get(item?.answerOptionId)
    if (!item || item.sequence !== index + 1 || typeof item.stem !== 'string' || !item.stem.trim()
      || (item.outcome !== 'FULL' && item.outcome !== 'ZERO') || typeof answer !== 'string') return null
    const chosen = item.selectedOptionId == null ? null : options.get(item.selectedOptionId)
    items.push({
      sequence: index + 1, stem: item.stem, correct: item.outcome === 'FULL', answer,
      chosen: typeof chosen === 'string' ? chosen : null,
      explanation: Object.fromEntries(Object.entries(record(item.explanation) ?? {})
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '')),
    })
  }
  return items
}

export function placementExplanation(item: PlacementReviewItem, locale: string): string | null {
  return item.explanation[locale] ?? item.explanation['zh-CN'] ?? item.explanation['en-US'] ?? null
}
