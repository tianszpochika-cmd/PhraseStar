import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { release } from '../../mobile/tests/helpers/first-release.mjs'

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const HELD = ['listening', 'speaking', 'writing', 'growth', 'games', 'rooms', 'avatar', 'membership']

test('every feature outside the first release has a plain notice in both languages', () => {
  for (const locale of ['zh-CN', 'en-US']) {
    const copy = release.firstReleaseText(locale)
    assert.deepEqual(Object.keys(copy.features).sort(), [...HELD].sort())
    for (const feature of HELD) {
      assert.equal(release.isHeldBack(feature), true, feature)
      const { name, title, reason } = copy.features[feature]
      assert.ok(name && title && reason, `${locale} ${feature}`)
      assert.doesNotMatch(title + reason, /媒体库|签发|占位|服务端|接口|service|API/iu)
    }
  }
  assert.equal(release.asHeldFeature('vocabulary'), null)
})

test('the router sends every held-back address to the shared notice', () => {
  const router = read('router/index.ts')
  for (const [path, feature] of [['/writing', 'writing'], ['/writing/practice', 'writing'], ['/listening', 'listening'], ['/speaking', 'speaking'], ['/world', 'growth'], ['/commerce', 'membership']]) {
    const start = router.indexOf(`path: '${path}',`)
    assert.ok(start > -1, path)
    assert.ok(router.slice(start, router.indexOf('meta:', start)).includes(`firstRelease('${feature}'`), path)
  }
  assert.match(router, /isHeldBack\(feature\)\s*\? \{ component: \(\) => import\('\.\.\/pages\/NotOpenPage\.vue'\)/)
})

test('navigation, home and search do not advertise held-back features', () => {
  const shell = read('layouts/AppShell.vue')
  assert.match(shell, /isHeldBack\('growth'\) \? \[\] : \[\{ name: 'world'/)
  assert.doesNotMatch(shell, /growth\[\d\]/)
  assert.match(read('pages/HomePage.vue'), /v-if="!isHeldBack\('growth'\)" class="world-invitation"/)
})
