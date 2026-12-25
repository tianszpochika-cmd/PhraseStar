import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const root = path.resolve(import.meta.dirname, '../..')
const { parse } = createRequire(path.join(root, 'apps/mobile/package.json'))('@vue/compiler-sfc')
const SUFFIX = '.__script.ts'

function vueFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : vueFiles(file)
    return entry.name.endsWith('.vue') ? [file] : []
  })
}

function script(file) {
  const { descriptor } = parse(fs.readFileSync(file, 'utf8'), { filename: file })
  return [descriptor.script?.content, descriptor.scriptSetup?.content].filter(Boolean).join('\n')
}

/** tsc skips .vue files, and the bundlers turn a name that does not exist into undefined. */
function missingNames(app) {
  const directory = path.join(root, 'apps', app)
  const config = ts.getParsedCommandLineOfConfigFile(path.join(directory, 'tsconfig.json'), { noEmit: true, skipLibCheck: true }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} })
  const files = vueFiles(path.join(directory, 'src')).map((file) => file + SUFFIX)
  const host = ts.createCompilerHost(config.options)
  const { readFile, fileExists, getSourceFile } = host
  const isScript = (file) => file.endsWith(SUFFIX)
  host.fileExists = (file) => isScript(file) ? fileExists(file.slice(0, -SUFFIX.length)) : fileExists(file)
  host.readFile = (file) => isScript(file) ? script(file.slice(0, -SUFFIX.length)) : readFile(file)
  host.getSourceFile = (file, ...rest) => isScript(file) ? ts.createSourceFile(file, host.readFile(file), rest[0], true, ts.ScriptKind.TS) : getSourceFile.call(host, file, ...rest)
  const declarations = config.fileNames.filter((file) => file.endsWith('.d.ts'))
  const program = ts.createProgram([...files, ...declarations], config.options, host)
  const found = []
  for (const file of files) {
    for (const diagnostic of program.getSemanticDiagnostics(program.getSourceFile(file))) {
      if ([2305, 2459, 2614, 2724].includes(diagnostic.code)) found.push(`${path.relative(root, file.slice(0, -SUFFIX.length))}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`)
    }
  }
  return { count: files.length, found }
}

for (const app of ['mobile', 'learner-web', 'admin-web']) {
  test(`${app}: every name a component imports exists`, () => {
    const { count, found } = missingNames(app)
    assert.ok(count > 5, `only ${count} components were read`)
    assert.deepEqual(found, [])
  })
}
