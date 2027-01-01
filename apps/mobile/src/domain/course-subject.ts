import { COURSE_SUBJECTS, courseSubject, type CourseRef, type CourseSubject } from '../../../../packages/domain/src/course-subject'

export { COURSE_SUBJECTS, courseSubject, type CourseSubject }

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
