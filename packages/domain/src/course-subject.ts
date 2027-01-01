/** What a course is about. Every client uses this to name, color and filter a course. */
export const COURSE_SUBJECTS = ['word', 'coach', 'grammar', 'reading', 'course'] as const
export type CourseSubject = (typeof COURSE_SUBJECTS)[number]
export interface CourseRef { contentCode: string; contentType: string }

const KINDS: Record<string, CourseSubject> = { VOCABULARY: 'word', PHRASE: 'word', GRAMMAR: 'grammar', SENTENCE: 'grammar', COURSE_UNIT: 'reading' }
/** The kind the server sends comes first. Units are told apart by code, the same way as in the study round of api-client. */
export function courseSubject({ contentCode, contentType }: CourseRef): CourseSubject {
  if (contentType !== 'COURSE_UNIT') return KINDS[contentType] ?? 'course'
  if (contentCode.startsWith('coach.')) return 'coach'
  return contentCode.startsWith('first-word.') || contentCode.endsWith('.phrases') ? 'word' : 'reading'
}
