import type { B10EnsurePlanRequest, B10CurrentPlanSummary } from '@englishflow/contracts'
import { mobileApiClient } from './client'
import { withDailyBudget } from '../../../../packages/domain/src/local-practice/daily-budget'
import {
  ensureIdempotencyKey,
  parsePlanTodayQueue,
  replanIdempotencyKey,
  type PlanTodayQueue,
} from '../domain/plan-today'

async function readQueue(): Promise<PlanTodayQueue> {
  const response = await mobileApiClient.request<unknown>('/learning/today')
  return withDailyBudget(parsePlanTodayQueue(response), response)
}

export async function readPlanToday(): Promise<PlanTodayQueue> {
  const queue = await readQueue()
  if (!queue.planId) return queue
  const plan = await readCurrentPlan()
  if (plan.planVersion !== queue.planVersion || plan.planId !== queue.planId) {
    return readQueue()
  }
  return { ...queue, targetMinutes: plan.targetMinutes, explanation: plan.explanation ?? queue.explanation }
}

export async function readCurrentPlan(): Promise<B10CurrentPlanSummary> {
  const raw = await mobileApiClient.request<unknown>('/learning/plans/current')
  const result = raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw
  if (!result || typeof result !== 'object' || !('targetMinutes' in result) || !('planVersion' in result)
    || !Number.isInteger(result.planVersion) || !Number.isInteger(result.targetMinutes)) throw new Error('INVALID_CURRENT_PLAN')
  return result as B10CurrentPlanSummary
}

export async function ensureLearningPlan(source: string, skipped = false): Promise<unknown> {
  const input: B10EnsurePlanRequest = skipped ? { skippedSessionId: source } : { placementReportId: source }
  const key = ensureIdempotencyKey(source)
  return mobileApiClient.request('/learning/plans:ensure', {
    method: 'POST', data: input, header: { 'Idempotency-Key': key },
  })
}

export async function replanLearningPlan(planVersion: number, clientEventId: string): Promise<unknown> {
  return mobileApiClient.request('/learning/plans:replan', {
    method: 'POST',
    data: { baseStateVersion: planVersion, confirmImpact: true, clientEventId },
    header: {
      'Idempotency-Key': replanIdempotencyKey(planVersion, clientEventId),
      'If-Match': String(planVersion),
    },
  })
}
