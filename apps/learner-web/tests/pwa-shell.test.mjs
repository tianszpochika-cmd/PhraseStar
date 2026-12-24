import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const file = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url))

test('T88 the manifest lists real icons in the sizes an installer needs', () => {
  const { icons, id, scope } = JSON.parse(file('manifest.webmanifest'))
  assert.deepEqual([id, scope], ['/', '/'])
  assert.deepEqual(icons.map((icon) => `${icon.sizes} ${icon.purpose}`), ['192x192 any', '512x512 any', '512x512 maskable'])
  for (const icon of icons) {
    const png = file(icon.src.slice(1))
    assert.equal(png.toString('latin1', 1, 4), 'PNG')
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes)
  }
})

test('T88 only a failed page load gets the offline page; API answers are neither cached nor replaced', async () => {
  const handlers = {}
  const stored = []
  const cache = { add: async (request) => { stored.push(request.url) } }
  const caches = { open: async () => cache, match: async (path) => `cached ${path}`, keys: async () => ['yuxuexing-shell-v1'], delete: async (key) => stored.push(`deleted ${key}`) }
  const self = { addEventListener: (name, handler) => { handlers[name] = handler }, skipWaiting: async () => {}, clients: { claim: async () => {} } }
  new Function('self', 'caches', 'fetch', 'Request', 'Response', file('sw.js').toString())(
    self, caches, async () => { throw new TypeError('offline') }, class { constructor(url) { this.url = url } }, { error: () => 'network error' })
  const wait = async (name) => { let work; handlers[name]({ waitUntil: (promise) => { work = promise } }); await work }
  await wait('install'); await wait('activate')
  assert.deepEqual(stored, ['/offline.html', 'deleted yuxuexing-shell-v1'])

  const answer = (request) => { let result; handlers.fetch({ request, respondWith: (value) => { result = value } }); return result }
  assert.equal(await answer({ method: 'GET', mode: 'navigate' }), 'cached /offline.html')
  assert.equal(answer({ method: 'GET', mode: 'cors' }), undefined)
  assert.equal(answer({ method: 'POST', mode: 'navigate' }), undefined)
})
