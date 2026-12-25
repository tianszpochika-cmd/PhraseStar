import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { firstRelease } from './helpers/first-release.mjs'

const pages = JSON.parse(fs.readFileSync(new URL('../src/pages.json', import.meta.url), 'utf8'))
const registered = new Set(pages.pages.map((page) => `/${page.path}`))

test('held-back pages resolve to a registered page that explains them', () => {
  const expected = {
    '/pages/world/world': '/pages/profile/profile',
    '/pages/growth/growth': '/pages/profile/profile',
    '/pages/practice/practice': '/pages/b2-practice/b2-practice',
    '/pages/b4-games/b4-games': '/pages/not-open/not-open?feature=games',
    '/pages/b4-social/b4-social': '/pages/not-open/not-open?feature=rooms',
    '/pages/b4-avatar/b4-avatar': '/pages/not-open/not-open?feature=avatar',
    '/pages/b5-commerce/b5-commerce': '/pages/not-open/not-open?feature=membership',
  }
  for (const [path, target] of Object.entries(expected)) {
    assert.equal(registered.has(path), true, path)
    assert.equal(firstRelease.notOpenPagePath(path), target)
    assert.equal(registered.has(target.split('?')[0]), true, target)
  }
})

test('open pages and the notices themselves are never redirected', () => {
  for (const path of registered) {
    if (!/world|growth|\/practice\/|b4-(games|social|avatar)|b5-commerce/.test(path)) assert.equal(firstRelease.notOpenPagePath(path), null, path)
  }
  assert.equal(firstRelease.notOpenFeature('games'), 'games')
  assert.equal(firstRelease.notOpenFeature('unknown'), 'growth')
})

test('there are four tabs, growth is part of Mine, and every tab is open', () => {
  const tabs = pages.tabBar.list.map((item) => item.pagePath)
  assert.deepEqual(tabs, ['pages/home/home', 'pages/b2-practice/b2-practice', 'pages/learn/learn', 'pages/profile/profile'])
  assert.equal(tabs.some((path) => firstRelease.notOpenPagePath(`/${path}`)), false)
})
