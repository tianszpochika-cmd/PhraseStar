import type { B8PublishedConsentDocument } from '@englishflow/contracts'

export const REQUIRED_CONSENT_PURPOSES = ['ACCOUNT_TERMS', 'PRIVACY_NOTICE', 'ADULT_LEARNING_ELIGIBILITY'] as const

export type RequiredConsentPurpose = typeof REQUIRED_CONSENT_PURPOSES[number]

export const requiredConsentItems = [
  { type: 'TERMS', purpose: 'ACCOUNT_TERMS', label: '账号条款' },
  { type: 'PRIVACY', purpose: 'PRIVACY_NOTICE', label: '隐私说明' },
  { type: 'ADULT_LEARNING', purpose: 'ADULT_LEARNING_ELIGIBILITY', label: '成人学习资格' },
] as const

type PublishedConsent = Pick<B8PublishedConsentDocument, 'type' | 'documentVersion' | 'documentDigest'> & { bodyText?: string }
export type RequiredConsentPublication = Readonly<Record<RequiredConsentPurpose, PublishedConsent>>

export class ConsentPublicationChangedError extends Error {
  constructor() {
    super('必要同意的发布版本已更新，请核对各项版本后重新确认。')
    this.name = 'ConsentPublicationChangedError'
  }
}

export const CONSENT_VERSION_UNREAD = '版本未读到'

export function emptyConsentChoices(): Record<RequiredConsentPurpose, boolean> {
  return {
    ACCOUNT_TERMS: false,
    PRIVACY_NOTICE: false,
    ADULT_LEARNING_ELIGIBILITY: false,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** IAM's authenticated publication is the source of each required document's version and digest. */
export function readRequiredConsentPublication(payload: unknown): RequiredConsentPublication | null {
  const root = isRecord(payload) ? payload.data ?? payload.result ?? payload : payload
  if (!isRecord(root)) return null
  const principal = isRecord(root.principal) ? root.principal : root
  const documents = Object.hasOwn(root, 'publishedConsentDocuments')
    ? root.publishedConsentDocuments
    : principal.publishedConsentDocuments
  if (!Array.isArray(documents) || documents.length !== requiredConsentItems.length) return null

  const entries: Array<[RequiredConsentPurpose, PublishedConsent]> = []
  for (const { type, purpose } of requiredConsentItems) {
    const document: unknown = documents.find((item: unknown) => isRecord(item) && item.type === type && item.purpose === purpose)
    if (!isRecord(document)) return null
    const { documentVersion, documentDigest } = document
    if (typeof documentVersion !== 'string' || !documentVersion || documentVersion.length > 64
      || documentVersion.trim() !== documentVersion || /[\u0000-\u001f\u007f]/.test(documentVersion)
      || typeof documentDigest !== 'string' || !/^[0-9a-f]{64}$/.test(documentDigest)) return null
    const { bodyText } = document
    entries.push([purpose, { type, documentVersion, documentDigest, ...(typeof bodyText === 'string' && bodyText.trim() ? { bodyText } : {}) }])
  }
  return Object.fromEntries(entries) as RequiredConsentPublication
}
