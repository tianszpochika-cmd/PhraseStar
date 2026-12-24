import type { AccountReauthenticationRequest, M1017AccountDeletion, M1017PrivacyDownloadGrant, M1017PrivacyExport } from '@englishflow/contracts'
import { getInMemoryAuthRequestSnapshot } from '../auth/access-token'
import { createClientId } from '../platform/client-id'
import { getGatewayBaseUrl } from '../platform/gateway'
import { MobileApiError, mobileApiClient, mobileIamBearerClient } from './client'

type Purpose = AccountReauthenticationRequest['purposeCode']

const data = <T>(response: unknown): T => (response as { data: T }).data
const key = () => ({ 'Idempotency-Key': createClientId('mobile-privacy') })
const post = async <T>(path: string, body: Record<string, unknown>): Promise<T> =>
  data(await mobileApiClient.request(path, { method: 'POST', data: body, header: key() }))

/** The password goes straight to the IAM TLS entry, as sign-in does, and never through the Gateway. */
async function confirmPassword(password: string, purposeCode: Purpose): Promise<string> {
  // This also renews an expired access token, which the direct IAM call below cannot do.
  await mobileApiClient.request('/iam/principal/me')
  const response = await mobileIamBearerClient.request('/auth/reauthentications', { method: 'POST', data: { password, purposeCode }, header: key() })
  return data<{ reauthenticationRef: string }>(response).reauthenticationRef
}

async function optional<T>(path: string): Promise<T | null> {
  try { return data<T>(await mobileApiClient.request(path)) } catch (error) {
    if (error instanceof MobileApiError && error.status === 404) return null
    throw error
  }
}

export const readCurrentExport = () => optional<M1017PrivacyExport>('/privacy/exports/current')
export const readCurrentDeletion = () => optional<M1017AccountDeletion>('/iam/account-deletions/current')

export async function startExport(password: string): Promise<M1017PrivacyExport> {
  const reauthenticationRef = await confirmPassword(password, 'DATA_EXPORT')
  return post('/privacy/exports', { reauthenticationRef, scope: 'ACCOUNT_AND_LEARNER_DATA', purposeCode: 'DATA_EXPORT' })
}

export async function requestAccountDeletion(password: string): Promise<M1017AccountDeletion> {
  const reauthenticationRef = await confirmPassword(password, 'ACCOUNT_DELETION')
  return post('/iam/account-deletions', { reauthenticationRef, confirmation: 'DELETE_ACCOUNT', reasonCode: 'USER_REQUEST' })
}

export async function cancelAccountDeletion(id: string, password: string): Promise<M1017AccountDeletion> {
  const reauthenticationRef = await confirmPassword(password, 'ACCOUNT_DELETION_CANCEL')
  return post(`/iam/account-deletions/${encodeURIComponent(id)}/cancel`, { reauthenticationRef })
}

/** Each link works once, so a new one is requested for every download. */
export async function downloadExport(exportId: string): Promise<void> {
  const grant = await post<M1017PrivacyDownloadGrant>(`/privacy/exports/${encodeURIComponent(exportId)}/download`, {})
  const url = `${new URL(getGatewayBaseUrl()).origin}${grant.downloadUrl}`
  const header = { Authorization: `Bearer ${getInMemoryAuthRequestSnapshot().accessToken ?? ''}` }
  // #ifdef H5
  const response = await fetch(url, { headers: header, cache: 'no-store' })
  if (!response.ok) throw new MobileApiError('download failed', response.status, null)
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1]
  const file = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = file
  link.download = name ?? 'phrasestar-data.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(file), 10_000)
  // #endif
  // #ifdef APP-PLUS
  await new Promise<void>((resolve, reject) => {
    uni.downloadFile({
      url, header, fail: reject,
      success: (result) => {
        if (result.statusCode !== 200) { reject(new MobileApiError('download failed', result.statusCode, null)); return }
        // The system sheet lets the person choose where to keep the file.
        const device = globalThis as typeof globalThis & { plus?: { runtime: { openFile(path: string, options: object, failed: (error: unknown) => void): void } } }
        device.plus?.runtime.openFile(result.tempFilePath, {}, reject)
        resolve()
      },
    })
  })
  // #endif
}
