export class ConsentHttpError extends Error {
  readonly status: number

  constructor(status: number, message = '请求没有完成') {
    super(message)
    this.name = 'ConsentHttpError'
    this.status = status
  }
}

export const WITHDRAW_BUTTON_LABEL = '撤回学习同意'
export const WITHDRAW_CONFIRM_COPY = '确认撤回后，学习能力会收回。账号仍会保留。'
export const WITHDRAW_DONE_COPY = '学习同意已撤回。学习能力已收回，账号仍保留。'
export const WITHDRAW_FAILED_COPY = '撤回没有完成。学习同意仍在。'

export type ConsentRequest = (path: string, init: {
  method: 'GET' | 'PUT'
  body?: unknown
  idempotencyKey?: string
}) => Promise<unknown>

export interface LearningConsentWithdrawalResult {
  withdrawn: boolean
  targetsStatus: number | null
  notice: string
  version: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordedAdultLearningDocument(payload: unknown): { version: string; digest: string } | null {
  const root = isRecord(payload) && isRecord(payload.data) ? payload.data : payload
  if (!isRecord(root) || !Array.isArray(root.items)) return null
  const records = root.items.filter((item: unknown) => isRecord(item)
    && item.type === 'ADULT_LEARNING' && item.purpose === 'ADULT_LEARNING_ELIGIBILITY')
  if (records.length !== 1 || !isRecord(records[0]) || !isRecord(records[0].document)) return null
  const { version, digest } = records[0].document
  return typeof version === 'string' && Boolean(version.trim())
    && typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest) ? { version, digest } : null
}

export async function runLearningConsentWithdrawal(request: ConsentRequest, idempotencyKey: string): Promise<LearningConsentWithdrawalResult> {
  let version: string | null = null
  try {
    const document = recordedAdultLearningDocument(await request('/iam/consents', { method: 'GET' }))
    if (!document) return { withdrawn: false, targetsStatus: null, notice: WITHDRAW_FAILED_COPY, version }
    version = document.version
    await request('/iam/consents', {
      method: 'PUT',
      body: { type: 'ADULT_LEARNING', version, decision: 'WITHDRAWN', expectedDocumentDigest: document.digest },
      idempotencyKey,
    })
  } catch {
    return { withdrawn: false, targetsStatus: null, notice: WITHDRAW_FAILED_COPY, version }
  }
  try {
    await request('/learner/targets', { method: 'GET' })
    return { withdrawn: false, targetsStatus: 200, notice: WITHDRAW_FAILED_COPY, version }
  } catch (error) {
    const status = error instanceof ConsentHttpError ? error.status : null
    if (status === 403) return { withdrawn: true, targetsStatus: 403, notice: WITHDRAW_DONE_COPY, version }
    return { withdrawn: false, targetsStatus: status, notice: WITHDRAW_FAILED_COPY, version }
  }
}
