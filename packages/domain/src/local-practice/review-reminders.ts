import type { LocalReviewConsent, LocalReviewRefresh } from '../../../contracts/generated/openapi'

export interface ReminderTransport {
  request<T>(path: string, method: 'GET' | 'POST' | 'PUT', body?: Record<string, number | boolean>, headers?: Record<string, string>): Promise<{ data: T }>
  key: (name: string) => string
}

export function reviewReminders(client: ReminderTransport) {
  const prefix = '/notifications/local-review/'
  const consent = async (): Promise<LocalReviewConsent> => {
    const result = (await client.request<LocalReviewConsent>(prefix + 'consent', 'GET')).data
    if (typeof result?.available !== 'boolean' || typeof result.granted !== 'boolean' || !Number.isSafeInteger(result.version) || result.version < 0) throw new Error('invalid reminder setting')
    return result
  }
  return {
    consent,
    async choose(value: LocalReviewConsent): Promise<LocalReviewConsent> {
      if (!value.available) throw new Error('unavailable')
      const command = { expectedVersion:value.version, granted:!value.granted }
      const response = await client.request<LocalReviewConsent>(prefix + 'consent', 'PUT', command,
        { 'If-Match':String(value.version), 'Idempotency-Key':client.key('reminder-choice') })
      if (response.data?.granted !== command.granted || response.data.version !== value.version + 1) throw new Error('invalid consent receipt')
      return consent()
    },
    async refresh(value: LocalReviewConsent): Promise<string> {
      if (!value.available || !value.granted) return ''
      const response = await client.request<LocalReviewRefresh>(prefix + 'refresh', 'POST',
        { expectedConsentVersion:value.version }, { 'Idempotency-Key':client.key('reminder-request') })
      switch (response.data?.status) {
        case 'READY': return 'reminderReady'
        case 'NO_DUE': return 'reminderEmpty'
        case 'DECLINED': return 'reminderDisabled'
        case 'QUIET': return 'reminderQuiet'
        default: throw new Error('invalid refresh receipt')
      }
    },
  }
}
