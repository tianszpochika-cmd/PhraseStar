import type { AccountReauthenticationRequest, M1017AccountDeletion, M1017PrivacyDownloadGrant, M1017PrivacyExport } from '@englishflow/contracts'
import { getInMemoryAccessToken, getInMemoryAuthSnapshot } from '../auth/access-token'
import { createClientId } from '../platform/client-id'
import { getGatewayBaseUrl, getIamAuthBaseUrl, requireIamAuthBaseUrl } from '../platform/gateway'
import { apiClient, ApiError, createApiClient } from './client'

type Purpose = AccountReauthenticationRequest['purposeCode']

const data = <T>(response: unknown): T => (response as { data: T }).data
const write = () => ({ headers: { 'Idempotency-Key': createClientId('privacy') } })

/** No forbidden handler: a refusal here is shown next to the button that caused it. */
const quiet = createApiClient({
  baseUrl: getGatewayBaseUrl(), credentials: 'include', getAccessToken: getInMemoryAccessToken, getAuthSnapshot: getInMemoryAuthSnapshot,
})

/** The password goes straight to the IAM TLS entry, as sign-in does, and never through the Gateway. */
async function confirmPassword(password: string, purposeCode: Purpose): Promise<string> {
  // This also renews an expired access token, which the direct IAM call below cannot do.
  await apiClient.get('/iam/principal/me')
  const iam = createApiClient({
    baseUrl: requireIamAuthBaseUrl(getIamAuthBaseUrl()), credentials: 'include',
    getAccessToken: getInMemoryAccessToken, getAuthSnapshot: getInMemoryAuthSnapshot,
  })
  return data<{ reauthenticationRef: string }>(await iam.post('/auth/reauthentications', { password, purposeCode }, write())).reauthenticationRef
}

async function optional<T>(path: string): Promise<T | null> {
  try { return data<T>(await apiClient.get(path)) } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export const readCurrentExport = () => optional<M1017PrivacyExport>('/privacy/exports/current')
export const readCurrentDeletion = () => optional<M1017AccountDeletion>('/iam/account-deletions/current')

export async function startExport(password: string): Promise<M1017PrivacyExport> {
  const reauthenticationRef = await confirmPassword(password, 'DATA_EXPORT')
  return data(await quiet.post('/privacy/exports', { reauthenticationRef, scope: 'ACCOUNT_AND_LEARNER_DATA', purposeCode: 'DATA_EXPORT' }, write()))
}

/** Each link works once, so a new one is requested for every download. */
export async function downloadExport(exportId: string): Promise<{ blob: Blob; name: string }> {
  const grant = data<M1017PrivacyDownloadGrant>(await apiClient.post(`/privacy/exports/${encodeURIComponent(exportId)}/download`, undefined, write()))
  const response = await fetch(new URL(grant.downloadUrl, getGatewayBaseUrl()), {
    headers: { Authorization: `Bearer ${getInMemoryAccessToken() ?? ''}` }, cache: 'no-store',
  })
  if (!response.ok) throw new ApiError('download failed', response.status, null)
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1]
  return { blob: await response.blob(), name: name ?? 'phrasestar-data.json' }
}

export async function requestAccountDeletion(password: string): Promise<M1017AccountDeletion> {
  const reauthenticationRef = await confirmPassword(password, 'ACCOUNT_DELETION')
  return data(await quiet.post('/iam/account-deletions', { reauthenticationRef, confirmation: 'DELETE_ACCOUNT', reasonCode: 'USER_REQUEST' }, write()))
}

export async function cancelAccountDeletion(id: string, password: string): Promise<M1017AccountDeletion> {
  const reauthenticationRef = await confirmPassword(password, 'ACCOUNT_DELETION_CANCEL')
  return data(await quiet.post(`/iam/account-deletions/${encodeURIComponent(id)}/cancel`, { reauthenticationRef }, write()))
}
