import { asHeldFeature, isHeldBack, type HeldFeature } from '@englishflow/i18n/first-release'

/** Pages whose feature is outside the first release (ADR-0032). They stay registered for later. */
const PAGE_FEATURES: Readonly<Record<string, HeldFeature>> = {
  '/pages/world/world': 'growth',
  '/pages/b4-games/b4-games': 'games',
  '/pages/b4-social/b4-social': 'rooms',
  '/pages/b4-avatar/b4-avatar': 'avatar',
  '/pages/b5-commerce/b5-commerce': 'membership',
}
const NOT_OPEN_PATH = '/pages/not-open/not-open'

/** The growth tab moved into the profile page. Its old address still works. */
const GROWTH_HOME = '/pages/profile/profile'
/** The old practice hub listed the same entries as the practice tab, one step further away. Its address still works. */
const PRACTICE_HOME = '/pages/b2-practice/b2-practice'

/** Address that explains why `path` cannot be opened yet, or null when it is open. */
export function notOpenPagePath(path: string): string | null {
  if (path === '/pages/growth/growth') return GROWTH_HOME
  if (path === '/pages/practice/practice') return PRACTICE_HOME
  const feature = PAGE_FEATURES[path]
  if (!feature || !isHeldBack(feature)) return null
  return feature === 'growth' ? GROWTH_HOME : `${NOT_OPEN_PATH}?feature=${feature}`
}

/** Unknown values fall back to the general notice instead of an empty page. */
export function notOpenFeature(value: unknown): HeldFeature { return asHeldFeature(value) ?? 'growth' }
