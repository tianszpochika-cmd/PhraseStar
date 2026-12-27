import type { AccountReview, AccountSkill } from '../../../contracts/phase2-local/types'
export type ReviewSource = { revision: number; snapshot: readonly AccountSkill[] }
export function reviewSource(response: unknown): ReviewSource
export function confirmReview(source: ReviewSource, minutes: AccountReview['minutes']): AccountReview
