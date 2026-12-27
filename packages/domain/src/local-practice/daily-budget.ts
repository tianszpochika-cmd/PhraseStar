import type { B10DailyAssignment, B10DailyBudget } from '../../../contracts/generated/openapi'

export type DailyEstimate = Required<Pick<B10DailyAssignment,
  'estimatedMinutes' | 'estimateVersion' | 'budgetLane' | 'primaryReasonCode' | 'candidateId'>>

export interface DailyBudgetView {
  dailyBudget?: B10DailyBudget
  estimates?: Readonly<Record<string, DailyEstimate>>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function budget(data: unknown, target: number): B10DailyBudget | undefined {
  if (!record(data)) return
  const {policyVersion,mode,quotaMinutes,totalCap,usedMinutes,remainingMinutes,plannedMinutes,reviewCap,
    goalCap,rotationCap,debtMinutes,catchUpDays,backlogRemainingAfterWindow,goalLightItemUnavailable} = data
  if (policyVersion !== 'P1_DAILY_PLAN_V1' || (mode !== 'NORMAL' && mode !== 'CATCH_UP')
    || (quotaMinutes !== 5 && quotaMinutes !== 15 && quotaMinutes !== 30 && quotaMinutes !== 45)
    || quotaMinutes !== target || !count(totalCap) || !count(usedMinutes) || !count(remainingMinutes)
    || !count(plannedMinutes) || !count(reviewCap) || !count(goalCap) || !count(rotationCap)
    || !count(debtMinutes) || !count(catchUpDays) || !count(backlogRemainingAfterWindow)
    || typeof goalLightItemUnavailable !== 'boolean' || plannedMinutes < usedMinutes
    || remainingMinutes !== Math.max(0,totalCap-usedMinutes)
    || plannedMinutes - usedMinutes > remainingMinutes || totalCap !== Math.ceil(quotaMinutes * 11 / 10)
    || mode === 'CATCH_UP' && (catchUpDays < 2 || catchUpDays > 7)) return
  return {policyVersion,mode,quotaMinutes,totalCap,usedMinutes,remainingMinutes,plannedMinutes,reviewCap,
    goalCap,rotationCap,debtMinutes,catchUpDays,backlogRemainingAfterWindow,goalLightItemUnavailable}
}

/** C4 is optional. The server's day, owner, ordering, and arrangement are
 * authoritative even if estimates cannot be displayed by this client. */
export function withDailyBudget<T extends {targetMinutes:number}>(queue:T, response:unknown): T & DailyBudgetView {
  const source = record(response) && 'data' in response ? response.data : response
  if (!record(source)) return queue
  const dailyBudget = budget(source.dailyBudget,queue.targetMinutes)
  if (!dailyBudget) return queue
  const estimates: Record<string,DailyEstimate> = {}
  const seen = new Set<string>()
  if (Array.isArray(source.items)) for (const row of source.items) {
    if (!record(row) || row.arrangement !== 'DUE') continue
    const {itemId,estimatedMinutes,estimateVersion,budgetLane,primaryReasonCode,candidateId} = row
    if (typeof itemId !== 'string' || !/^[1-9][0-9]{0,14}$/.test(itemId)) continue
    if (seen.has(itemId)) { delete estimates[itemId]; continue }
    seen.add(itemId)
    if (!count(estimatedMinutes) || estimatedMinutes < 1 || estimatedMinutes > 45
      || typeof estimateVersion !== 'string' || !estimateVersion.trim() || estimateVersion.length>64
      || typeof primaryReasonCode !== 'string' || !/^[A-Z][A-Z0-9_]{1,95}$/.test(primaryReasonCode)
      || typeof candidateId !== 'string' || !candidateId.trim() || candidateId.length>96
      || budgetLane !== 'REVIEW_REPAIR' && budgetLane !== 'GOAL_NEW' && budgetLane !== 'SKILL_ROTATION') continue
    estimates[itemId] = {estimatedMinutes,estimateVersion,budgetLane,primaryReasonCode,candidateId}
  }
  return {...queue,dailyBudget,estimates}
}

export const reasonLabels: Readonly<Record<string,string>> = {
  RESUME_SESSION:'reasonResume', SUBMISSION_CONFIRMATION:'reasonConfirm',
  D1_VERIFICATION:'verifyD1', D7_VERIFICATION:'verifyD7', DUE_TODAY:'dueReview',
  OVERDUE_HIGH_RISK:'reasonPriority', RECENT_MISTAKE:'reasonMistake', REPEATED_ERROR_CATEGORY:'reasonRepeated',
  GOAL_FOUNDATION:'reasonFoundation', GOAL_COLLEGE_CET:'reasonCet', GOAL_POSTGRADUATE_ENGLISH:'reasonExam',
  GOAL_WORKPLACE_DAILY:'reasonWork', PLAN_CHECKPOINT:'reasonCheckpoint', NEW_CORE:'reasonNew',
  SKILL_ROTATION:'reasonRotation', CATCH_UP_PROTECTION:'reasonCatchUp', MANUAL_LEGAL_COURSE:'reasonCourse',
  GOAL_LIGHT_ITEM_UNAVAILABLE:'budgetUnavailable', CONTENT_ESTIMATE_UNSCHEDULABLE:'reasonPostponed',
}

type Display = (key:string, params?:Record<string,number>) => string

export function budgetSummary(data:B10DailyBudget|undefined,translate:Display):string[] {
  if (!data) return []
  // Today's remaining scheduled workload excludes unassigned headroom. None
  // of these fields are recorded time or the duration shown on a report.
  const lines = [translate('budgetSummary',{total:data.plannedMinutes,remaining:data.plannedMinutes-data.usedMinutes})]
  if (data.mode === 'CATCH_UP') {
    lines.push(translate('budgetCatchUp',{days:data.catchUpDays,cap:data.reviewCap}))
    if (data.backlogRemainingAfterWindow>0) lines.push(translate('budgetCarry',{count:data.backlogRemainingAfterWindow}))
  }
  if (data.goalLightItemUnavailable) lines.push(translate('budgetUnavailable'))
  return lines
}

export function estimateLabel(estimate:DailyEstimate|undefined,translate:Display):string {
  if (!estimate) return ''
  const key=reasonLabels[estimate.primaryReasonCode]
  const time=translate('estimateMinutes',{minutes:estimate.estimatedMinutes})
  // The row already displays the review or verification label.
  if (!key || key==='dueReview' || key==='verifyD1' || key==='verifyD7') return time
  return time + ' · ' + translate(key)
}
