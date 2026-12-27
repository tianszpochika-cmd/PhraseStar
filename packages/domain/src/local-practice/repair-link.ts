// Opaque only in the sense of navigation: the paper and question are public
// positions. All eligibility, pins and attempt state are read again as owner.
export type SkillRepairLink = `${'CET4' | 'CET6' | 'checkpoint'}-${0 | 1 | 2 | 3}`

export function parseSkillRepairLink(value: unknown): SkillRepairLink | undefined {
  if (typeof value !== 'string' || !/^(?:CET[46]|checkpoint)-[0-3]$/.test(value)) return
  return value as SkillRepairLink
}

export function skillRepairPath(app: 'web' | 'h5', value: unknown) {
  const target = parseSkillRepairLink(value)
  if (!target) return
  const path = app === 'web' ? '/listening?' : '/pages/not-open/not-open?feature=listening&'
  return path + 'localPractice=1&repair=' + target
}
