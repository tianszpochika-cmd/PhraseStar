import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const appRoot = path.resolve(import.meta.dirname, '..')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const read = (file) => fs.readFileSync(path.join(appRoot, file), 'utf8')

function load(file, imports = {}, globals = {}) {
  const compiled = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', ...Object.keys(globals), compiled)((id) => {
    if (!(id in imports)) throw new Error(`unexpected import ${id}`)
    return imports[id]
  }, module, module.exports, ...Object.values(globals))
  return module.exports
}

const hex = (bytes) => Buffer.from(bytes).toString('hex')
const sha = load('src/platform/sha256.ts')

/** Same starting point as the App logic layer: none of these globals exist. */
function bareRuntime(target = {}) {
  load('src/platform/app-runtime.ts', { 'core-js/web/url': {}, 'core-js/web/url-search-params': {}, './sha256': sha }, { globalThis: target })
  return target
}

test('sha256 matches Node for every length around the block boundaries', () => {
  for (let length = 0; length <= 200; length += 1) {
    const bytes = crypto.randomBytes(length)
    assert.equal(hex(sha.sha256(bytes)), crypto.createHash('sha256').update(bytes).digest('hex'), `length ${length}`)
  }
  const long = crypto.randomBytes(300_001)
  assert.equal(hex(sha.sha256(long)), crypto.createHash('sha256').update(long).digest('hex'))
})

test('a bare App runtime gets the digest and text encoder that answers and consents need', async () => {
  const runtime = bareRuntime()
  const encoder = new runtime.TextEncoder()
  for (const text of ['', 'answer A', '语学星 · 同意书', 'emoji 🎧 mixed', 'ÿ߿ࠀ', 'lone \ud800 half']) {
    assert.deepEqual([...encoder.encode(text)], [...new TextEncoder().encode(text)], JSON.stringify(text))
    const digest = await runtime.crypto.subtle.digest('SHA-256', encoder.encode(text))
    assert.equal(hex(new Uint8Array(digest)), crypto.createHash('sha256').update(text.toWellFormed()).digest('hex'))
  }
  await assert.rejects(runtime.crypto.subtle.digest('MD5', new Uint8Array()), /Unsupported digest/)
  assert.equal(runtime.crypto.randomUUID, undefined, 'a weak random source must not pose as WebCrypto')
})

test('existing browser APIs are left alone', () => {
  const subtle = {}
  class Encoder {}
  const runtime = bareRuntime({ TextEncoder: Encoder, crypto: { subtle } })
  assert.equal(runtime.TextEncoder, Encoder)
  assert.equal(runtime.crypto.subtle, subtle)
})

test('the vue-demi adapter exports every name Pinia imports', () => {
  const pinia = fs.readFileSync(appRequire.resolve('pinia/dist/pinia.mjs'), 'utf8')
  const wanted = /import\s*\{([^}]+)\}\s*from\s*'vue-demi'/.exec(pinia)[1].split(',').map((name) => name.trim())
  const adapter = load('src/compat/vue-demi.ts', { vue: appRequire('vue') })
  for (const name of wanted) assert.notEqual(adapter[name], undefined, name)
  assert.doesNotMatch(read('src/compat/vue-demi.ts').replace(/\/\*[\s\S]*?\*\//g, ''), /export \*/)
})

test('App builds load the runtime before the pages', () => {
  const config = read('vite.config.ts')
  assert.match(config, /plugins: \[vueRouterPublicEntryPlugin, uni\(\), appRuntimePlugin\]/)
  assert.match(config, /import '\.\/platform\/app-runtime'/)
})
