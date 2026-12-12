import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../../src/domain/onboarding-consent-copy.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})
const module = { exports: {} }
new Function('module', 'exports', outputText)(module, module.exports)
export const consentCopy = module.exports

export function publishedConsentDocuments(revision = 'v1') {
  return consentCopy.requiredConsentItems.map(({ type, purpose }, index) => ({
    type, purpose, documentVersion: `${['terms', 'privacy', 'adult'][index]}-${revision}`,
    documentDigest: createHash('sha256').update(type + revision).digest('hex'),
  }))
}
