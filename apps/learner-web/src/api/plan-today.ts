import type { B10EnsurePlanRequest, B10CurrentPlanSummary } from '@englishflow/contracts'
import { apiClient } from './client'
import {
  ensureIdempotencyKey,
  parsePlanTodayQueue,
  replanIdempotencyKey,
  type PlanTodayQueue,
} from '../domain/plan-today'

export async function readPlanTodayQueue(): Promise<PlanTodayQueue> {
  const queue = parsePlanTodayQueue(await apiClient.get<unknown>('/learning/today'))
  if (!queue.planId) return queue
  const plan = await readCurrentPlan()
  if (plan.planVersion !== queue.planVersion || plan.planId !== queue.planId) {
    return parsePlanTodayQueue(await apiClient.get<unknown>('/learning/today'))
  }
  return { ...queue, targetMinutes: plan.targetMinutes, explanation: plan.explanation ?? queue.explanation }
}

export async function readCurrentPlan(): Promise<B10CurrentPlanSummary> {
  const raw = await apiClient.get<unknown>('/learning/plans/current')
  const result = raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw
  if (!result || typeof result !== 'object' || !('targetMinutes' in result) || !('planVersion' in result)
    || !Number.isInteger(result.planVersion) || !Number.isInteger(result.targetMinutes)) throw new Error('INVALID_CURRENT_PLAN')
  return result as B10CurrentPlanSummary
}

export async function ensureLearningPlan(source: string, skipped = false): Promise<unknown> {
  const input: B10EnsurePlanRequest = skipped ? { skippedSessionId: source } : { placementReportId: source }
  const key = ensureIdempotencyKey(source)
  return apiClient.post('/learning/plans:ensure', input, { headers: { 'Idempotency-Key': key } })
}

export async function replanLearningPlan(planVersion: number, clientEventId: string): Promise<unknown> {
  return apiClient.post('/learning/plans:replan', {
    baseStateVersion: planVersion,
    confirmImpact: true,
    clientEventId,
  }, {
    headers: {
      'Idempotency-Key': replanIdempotencyKey(planVersion, clientEventId),
      'If-Match': String(planVersion),
    },
  })
}
