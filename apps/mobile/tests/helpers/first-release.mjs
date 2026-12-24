import fs from 'node:fs'
import ts from 'typescript'

const root = new URL('../../../../', import.meta.url)
function load(file, modules = {}) {
  const code = ts.transpileModule(fs.readFileSync(new URL(file, root), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => {
    if (!(name in modules)) throw new Error(`Unexpected import ${name} in ${file}`)
    return modules[name]
  }, module, module.exports)
  return module.exports
}

/** The real switch and path table, so page tests follow the actual first-release scope. */
export const release = load('packages/i18n/src/first-release.ts')
export const firstRelease = load('apps/mobile/src/domain/first-release.ts', { '@englishflow/i18n/first-release': release })
