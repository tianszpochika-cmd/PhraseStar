// L53-02. Web and H5 share the same authenticated topic list.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../../../packages/domain/src/local-grammar.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
})
const { availableLevels, bindGrammar, grammarDesk } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
)

function topic(level, id) {
  return {
    topicCode: level.toLowerCase() + '-' + id,
    cefrLevel: level,
    contentCode: 'lab.practice.workbook.' + level.toLowerCase() + '.' + id,
    contentVersionId: id, kind: 'FILL_BLANK', correct: 0, answered: 0, point: 'Plural',
  }
}

test('grades reflect published topics, preserve a valid choice and recover after withdrawal', async () => {
  const state = grammarDesk()
  let topics = [topic('B2', 1), topic('A2', 2), topic('B2', 3)]
  const desk = bindGrammar(state, {
    allowed: () => true,
    send: async () => ({ data: {
      version: 'local-grammar-v1', revision: 1, phase: 'IDLE',
      serverTime: '2026-12-27T08:30:00Z', topics,
    } }),
  })
  await desk.reload()
  assert.deepEqual(availableLevels(state), ['A2', 'B2'])
  assert.equal(state.level, 'A2')
  state.level = 'B2'
  await desk.reload()
  assert.equal(state.level, 'B2')
  topics = [topic('C1', 4)]
  await desk.reload()
  assert.deepEqual(availableLevels(state), ['C1'])
  assert.equal(state.level, 'C1')
  topics = []
  await desk.reload()
  assert.deepEqual(availableLevels(state), [])
  assert.equal(state.error, undefined)
  desk.hide()
  assert.equal(state.page, undefined)
})
