import { apiClient } from '../api/client'
import { skillsRoute } from '../../../../packages/domain/src/local-practice/account'
import { progressSnapshot } from '../../../../packages/domain/src/local-practice/progress'
import { LabError, type localAiClient } from '../../../../packages/domain/src/local-ai/client'
import { reviewSource, type ReviewSource } from '../../../../packages/domain/src/local-ai/review-source.mjs'

export { confirmReview, type ReviewSource } from '../../../../packages/domain/src/local-ai/review-source.mjs'

// A dedicated verification build still requires the independently enabled server and bound beta identity.
export const benchmarkMode = import.meta.env.DEV && import.meta.env.VITE_LOCAL_AI_BENCHMARK === '1'
  && new URLSearchParams(window.location.search).get('localAiBenchmark') === '1'

export async function readReviewSource(client: ReturnType<typeof localAiClient>): Promise<ReviewSource> {
  try {
    const response = await client.reviewSource(() => apiClient.get(skillsRoute + '?include=progress'))
    progressSnapshot(response)
    return reviewSource(response)
  } catch (error) {
    if (error instanceof LabError) throw error
    const status = typeof error === 'object' && error !== null && 'status' in error ? error.status : null
    throw new LabError(typeof status === 'number' && [401, 403, 409, 429].includes(status) ? status : 503)
  }
}
