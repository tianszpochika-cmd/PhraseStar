import type { SpotName } from '../theme/spots'

/** What a course is about. It decides the planet, the color and the filter a course stands under. */
export const COURSE_SUBJECTS = ['word', 'coach', 'grammar', 'reading', 'course'] as const satisfies readonly SpotName[]
export type CourseSubject = (typeof COURSE_SUBJECTS)[number]
interface CourseRef { contentCode: string; contentType: string }

const KINDS: Record<string, CourseSubject> = { VOCABULARY: 'word', PHRASE: 'word', GRAMMAR: 'grammar', SENTENCE: 'grammar', COURSE_UNIT: 'reading' }
/** The kind the server sends comes first. Units are told apart by code, the same way as in the study round of api-client. */
export function courseSubject({ contentCode, contentType }: CourseRef): CourseSubject {
  if (contentType !== 'COURSE_UNIT') return KINDS[contentType] ?? 'course'
  if (contentCode.startsWith('coach.')) return 'coach'
  return contentCode.startsWith('first-word.') || contentCode.endsWith('.phrases') ? 'word' : KINDS.COURSE_UNIT
}

/** The subjects a list really has, in their fixed order. */
export function subjectsIn(list: readonly CourseRef[]): CourseSubject[] {
  const found = new Set(list.map(courseSubject))
  return COURSE_SUBJECTS.filter((subject) => found.has(subject))
}

/** A short shelf takes one course of each subject in turn, so it does not show only the first kind. */
export function mixedShelf<T extends CourseRef>(list: readonly T[], size: number): T[] {
  const lanes = subjectsIn(list).map((subject) => list.filter((item) => courseSubject(item) === subject))
  const mixed: T[] = []
  for (let at = 0; mixed.length < Math.min(size, list.length); at++) for (const lane of lanes) if (lane[at]) mixed.push(lane[at])
  return mixed.slice(0, size)
}
