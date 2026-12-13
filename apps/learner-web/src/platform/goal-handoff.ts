import type { DailyQuotaMinutes } from '../domain/b1'

/** One-shot public suggestion. Never changes an existing goal or saves a target. */
export function suggestedMinutes(path: string, query: URLSearchParams): DailyQuotaMinutes | null {
  if (!['/register', '/login'].includes(path) || query.getAll('dailyMinutes').length !== 1) return null
  const value = query.get('dailyMinutes')
  return ([5,15,30,45] as const).find(n => String(n) === value) ?? null
}
let pending = typeof window !== 'undefined' ? suggestedMinutes(window.location.pathname, new URLSearchParams(window.location.search)) : null
export function consumeMinutes() {
  const value = pending
  pending = null
  return value
}
