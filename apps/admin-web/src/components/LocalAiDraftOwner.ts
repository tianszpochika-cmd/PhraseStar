import { adminClient, type AdminApiClient, type AdminRequestOptions } from '../api/client'
import { createContentServiceCommandAdapter } from '../api/content-service-command-adapter'
import type { Candidate } from './LocalAiDraft'

export async function checkSavedDraft(code: string) {
  if (!/^lab\.ai\.reading\.[a-f0-9]{32}$/.test(code)) throw new Error('Expected a local draft code')
  const saved = await createContentServiceCommandAdapter().getEditorDraft(code)
  const items = saved.payload?.items
  if (saved.status !== 'DRAFT' || saved.versionNumber !== 1 || saved.sourceCode !== 'LOCAL-EN-AI-V1'
    || !saved.title || saved.licenseCode !== 'PENDING-REVIEW' || saved.allowsLearning || saved.publishedVersionNumber
    || saved.permittedChannels.length || saved.authorizationEvidenceRef || !Array.isArray(items) || items.length !== 1
    || !saved.payload || ['readingArticle', 'gradableQuestions', 'readingRuleSeal'].some(k => k in saved.payload!))
    throw new Error('Owner readback mismatch')
  const source: unknown = items[0]?.definition?.origin?.sourceDigest
  if (typeof source !== 'string' || !/^[a-f0-9]{64}$/.test(source) || !code.endsWith(source.slice(0, 32)))
    throw new Error('Draft provenance mismatch')
  return { title: saved.title, code, version: saved.versionNumber, license: saved.licenseCode }
}

// Use the normal admin client. This adapter is restricted to one append-only command
// and its owner-scoped readback, including retries after a lost receipt.
export async function appendCandidate(entry: Candidate, client: AdminApiClient = adminClient) {
  const { command, digest } = entry
  const path = '/admin/content-commands'
  if (!/^[0-9a-f]{64}$/.test(digest) || command.contentCode !== 'lab.ai.reading.' + digest.slice(0, 32)
      || command.sourceCode !== 'LOCAL-EN-AI-V1' || command.licenseCode !== 'PENDING-REVIEW'
      || command.permittedChannels || command.authorizationEvidenceRef || command.allowsLearning !== false) {
    throw new Error('Invalid candidate')
  }
  const bound: AdminApiClient = {
    request<T>(url: string, options: AdminRequestOptions = {}) {
      if (url === path + '/' + command.contentCode && options.method === 'GET') return client.request<T>(url, options)
      const body = options.body as { command?: string; contentCode?: string; expectedStateVersion?: number }
      if (url !== path || options.method !== 'POST' || body?.command !== 'CREATE_DRAFT'
          || body.contentCode !== command.contentCode || body.expectedStateVersion !== 0) {
        throw new Error('Only a new draft may be created')
      }
      return client.request<T>(url, { ...options, headers: { 'Idempotency-Key': 'local-ai-' + digest } })
    },
  }
  const adapter = createContentServiceCommandAdapter({ client: bound })
  const receipt = await adapter.createDraft(command)
  if (receipt.status !== 'ACCEPTED') throw new Error('Draft not accepted')
  const saved = await adapter.getEditorDraft(command.contentCode)
  if (saved.status !== 'DRAFT' || saved.versionNumber !== 1 || saved.sourceCode !== command.sourceCode
      || saved.title !== command.title || saved.licenseCode !== command.licenseCode || saved.publishedVersionNumber
      || saved.allowsLearning || saved.permittedChannels.length || saved.authorizationEvidenceRef) {
    throw new Error('Owner readback mismatch')
  }
  return command.contentCode
}
