import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
import { expectedFields } from '../../../scripts/dev/local-ai-browser-draft.mjs'

const { prepareCandidate } = await import('../src/components/LocalAiDraft.ts')
const draft = {
  state: 'DELIVERED', synthetic: true, task: 'content', provider: 'qwen4-35b-a3b-local', prompt_version: '1.4.0',
  result: {
    source: 'LOCAL_QWEN', model: 'qwen4-35b-a3b-local', prompt_version: '1.4.0', status: 'draft', level: 'A2',
    words: [{ headword: 'basket', meaningCn: '篮子', example: { en: 'The basket was empty.', cn: '篮子是空的。' } }],
    reading: { title: 'Market Day', blocks: [
      { text: 'Jo came to the market.', translation: '乔来到了市场。' },
      { text: 'She carried a basket.', translation: '她提着一个篮子。' },
    ] },
    questions: [{stem:'What did Jo carry?', options:['A basket','A mirror','A bowl'], answerIndex:0,
      evidenceBlockId:'block-2', explanation:'第二段说明了她手里拿的东西。'}],
  },
}

test('one stable local draft keeps the reading and answer separate from display fields', async () => {
  const result = await prepareCandidate(draft)
  assert.deepEqual(await prepareCandidate(structuredClone(draft)),result)
  const {command} = result
  assert.equal(command.allowsLearning,false)
  assert.equal(command.licenseCode,'PENDING-REVIEW')
  assert.doesNotMatch(JSON.stringify(command.payload.items), /correctOption|gradeableQuestions|readingArticle|answerRule/)
  assert(!JSON.stringify(command.payload).includes(draft.result.questions[0].explanation))
  const {contentCode, payload, ...fields} = command
  const input = {command:'CREATE_DRAFT', expectedStateVersion:0, contentCode, content:{...fields,...payload}}
  assert.equal(Object.keys(expectedFields(input)).length,25)
  assert.throws(() => expectedFields({...input, command:'SAVE_DRAFT'}))
  assert.throws(() => expectedFields({...input, content:{...input.content,allowsLearning:true}}))
})

test('no save candidate for simulated, revoked, misattributed or ambiguous material', async () => {
  for (const mutate of [
    row => { row.synthetic = false }, row => { row.result.source = 'MOCK' },
    row => { row.state = 'WITHDRAWN' }, row => { row.result.prompt_version = 'invented' },
    row => { row.result.questions[0].answerIndex = 1 },
    row => { row.result.questions[0].evidenceBlockId = 'block-1' },
    row => { row.result.questions[0].options[1] = 'a basket' },
    row => { row.result.words[0].example.en = 'A different phrase.' },
  ]) {
    const record = structuredClone(draft)
    mutate(record)
    await assert.rejects(prepareCandidate(record))
  }
})
