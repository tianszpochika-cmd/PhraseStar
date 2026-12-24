import { readFileSync } from 'node:fs'
import ts from 'typescript'

// The real shared helpers, so API fixtures exercise the same parser as the pages.
function load(relative) {
  const source = readFileSync(new URL(`../../../../packages/${relative}`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} }
  new Function('module', 'exports', outputText)(module, module.exports)
  return module.exports
}

export const verifiedPracticeModules = {
  '@englishflow/api-client': load('api-client/src/verified-practice.ts'),
  '@englishflow/i18n/verified-practice': load('i18n/src/mobile-resources/verified-practice.ts'),
}
