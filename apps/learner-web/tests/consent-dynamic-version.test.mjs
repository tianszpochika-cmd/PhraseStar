import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { consentCopy, publishedConsentDocuments } from './support/onboarding-consent.mjs'

const appRoot = path.resolve(import.meta.dirname, '..')
const source = fs.readFileSync(path.join(appRoot, 'src/api/learner-content.ts'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

class ApiError extends Error {
  constructor(status) {
    super(`HTTP ${status}`)
    this.status = status
    this.details = {}
  }
}

class LearnerContentReadModelError extends Error {
  constructor({ code, status, retryable, message }) {
    super(message)
    Object.assign(this, { code, status, retryable })
  }
}

function portFor(request) {
  const module = { exports: {} }
  const require = (name) => {
    if (name === './client') return { ApiError, apiClient: { request } }
    if (name === '../domain/onboarding-consent-copy') return consentCopy
    if (name === '../domain/learner-content') return { LearnerContentReadModelError }
    if (name === '../domain/b1') return {
      assessmentQuestions: [],
      createDefaultAssessment: () => ({}),
      createDefaultOnboarding: () => ({}),
      dailyQuotaOptions: [5, 15, 30, 45],
      targetGoals: [{ value: 'WORKPLACE', label: '职场英语', description: '' }],
    }
    if (name === '../auth/access-token') return { setInMemoryAccessToken: () => {} }
    if (name === '../stores/session') return {
      useSessionStore: () => ({ isLearningReady: true, refreshSilently: async () => true }),
    }
    if (name === '../stores/pinia') return { pinia: {} }
    throw new Error(`unexpected module: ${name}`)
  }
  new Function('require', 'module', 'exports', compiled)(require, module, module.exports)
  return module.exports.learnerContentPort
}

function principal(publication, accepted = false) {
  return { data: { adultGate: 'PASSED', consentState: { accepted, unsatisfiedPurposes: [] }, publishedConsentDocuments: publication } }
}

function shown(documents) {
  return consentCopy.readRequiredConsentPublication(principal(documents))
}

test('BC-008 submits each confirmed IAM document version and digest once', async () => {
  const documents = publishedConsentDocuments()
  const writes = []
  const port = portFor(async (path, options = {}) => {
    if (path === '/iam/principal/me') return principal(writes.length ? undefined : documents, writes.length === 3)
    assert.equal(path, '/iam/consents')
    writes.push(options)
    return { data: { accepted: true } }
  })
  await port.recordRequiredConsents('evt-confirmed-v1', shown(documents))
  assert.deepEqual(writes.map(({ body }) => body), documents.map(({ type, documentVersion, documentDigest }) => ({
    type, version: documentVersion, decision: 'ACCEPTED', expectedDocumentDigest: documentDigest,
  })))
  assert.equal(new Set(writes.map(({ headers }) => new Headers(headers).get('Idempotency-Key'))).size, 3)
})

test('a newly published version or digest requires confirmation before any write', async () => {
  const initial = publishedConsentDocuments()
  for (const changed of [publishedConsentDocuments('v2'), initial.map((doc, index) => index === 1 ? { ...doc, documentDigest: 'a'.repeat(64) } : doc)]) {
    const paths = []
    const port = portFor(async (path) => {
      paths.push(path)
      return principal(changed)
    })
    await assert.rejects(port.recordRequiredConsents('evt-stale-v1', shown(initial)), consentCopy.ConsentPublicationChangedError)
    assert.deepEqual(paths, ['/iam/principal/me'])
  }
})

test('a server conflict stops the batch without re-signing any changed publication', async () => {
  const documents = publishedConsentDocuments()
  const calls = []
  const port = portFor(async (path, options = {}) => {
    calls.push({ path, body: options.body })
    if (path === '/iam/principal/me') return principal(documents)
    if (options.body.type === 'PRIVACY') throw new ApiError(409)
    return { data: { accepted: true } }
  })
  await assert.rejects(port.recordRequiredConsents('evt-conflict-v1', shown(documents)), consentCopy.ConsentPublicationChangedError)
  assert.deepEqual(calls.map(({ path, body }) => [path, body?.type]), [
    ['/iam/principal/me', undefined], ['/iam/consents', 'TERMS'], ['/iam/consents', 'PRIVACY'],
  ])
})

test('an incomplete or unreachable publication cannot fall back to a different document version', async () => {
  for (const missing of [principal(undefined), new ApiError(503)]) {
    const calls = []
    const port = portFor(async (path) => {
      calls.push(path)
      if (missing instanceof Error) throw missing
      return missing
    })
    await assert.rejects(port.recordRequiredConsents('evt-missing-v1', shown(publishedConsentDocuments())))
    assert.deepEqual(calls, ['/iam/principal/me'])
  }
})

test('a different signed-in identity cannot receive the rest of a pending decision', async () => {
  let current = true
  const documents = publishedConsentDocuments()
  const writes = []
  const port = portFor(async (path, options) => {
    if (path === '/iam/principal/me') return principal(documents)
    writes.push(options.body.type)
    current = false
    return { data: { accepted: true } }
  })
  await assert.rejects(port.recordRequiredConsents('evt-switch-owner', shown(documents), () => current), /登录身份已变化/)
  assert.deepEqual(writes, ['TERMS'])
})
