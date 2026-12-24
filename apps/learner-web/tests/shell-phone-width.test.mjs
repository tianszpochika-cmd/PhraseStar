import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const shell = readFileSync(new URL('../src/layouts/AppShell.vue', import.meta.url), 'utf8')

test('the hidden sidebar leaves no reserved column on phones', () => {
  const reserve = shell.indexOf('@media (max-width: 1190px)')
  const release = shell.search(/@media \(max-width: 650px\) \{ \.app-shell\.v2-shell \.v2-main \{ width: 100%; margin-left: 0; \}/)
  assert.ok(reserve > -1)
  assert.ok(release > reserve, 'the phone rule must come after the rule that reserves the sidebar column')
})
