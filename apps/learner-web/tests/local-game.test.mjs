import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'

const { answerOf, bindGame, gameCodes, gameRoute, initialGame, parseGame } =
  await import('../../../packages/domain/src/local-game/session.ts')
const { localGameCopy } = await import('../../../packages/i18n/src/local-game.ts')
const sessionId = 'round_' + 'a'.repeat(32)
const labels = {
  SENTENCE_TRAIN: ['are', 'We', 'ready.'], WORD_MATCH: ['伙伴', '卡片', '轨道'],
  WORD_DEFENSE: ['track','partner','card'], WORD_PUZZLE: ['e','l','t','t','r','e'],
}
function running(code = 'SENTENCE_TRAIN') {
  return {
    state: 'RUNNING', gameCode: code, sessionId, seq: 1, correct: 0, position: 1, total: 3,
    challenge: { itemCode: 'local.synthetic', instruction: code === 'WORD_DEFENSE' ? '卡片' : code === 'WORD_PUZZLE' ? '信件' : '',
      labels: labels[code], ...(code === 'WORD_MATCH' ? { words:['track','partner','card'] } : {}),
      ...(code === 'WORD_DEFENSE' ? { remainingMs: 20000 } : {}) },
  }
}

test('L15-01: no missing game code, leaked answer, unsafe challenge, bogus feedback or invented settlement', () => {
  for (const code of gameCodes) assert.equal(parseGame({ data: running(code) }).gameCode, code)
  assert.deepEqual(parseGame({ data: { state: 'EMPTY' } }), { state: 'EMPTY' })
  const row = running()
  for (const bad of [
    null, { gameCode:'OTHER' }, { sessionId:'wrong' }, { seq:0 }, { total:4 }, { position:0 },
    { challenge:{ ...row.challenge, expected:'2,1,3' } }, { challenge:{ ...row.challenge, labels:['one'] } },
    { gameCode:'WORD_PUZZLE' }, { gameCode:'WORD_MATCH' }, { gameCode:'WORD_DEFENSE' },
    { state:'FEEDBACK', feedback:{ late:true, correct:true, correction:'invalid' } },
    { state:'FINISHED', passed:true, xp:-1 },
  ]) assert.throws(() => parseGame({ data: bad && { ...row, ...bad } }))
  assert.equal(localGameCopy('zh-CN').heading, localGameCopy('unknown').heading)
  for (const code of gameCodes) assert.notEqual(localGameCopy('en-US').rules[code], localGameCopy('zh-CN').rules[code])
})

for (const [code, sequence, expected] of [
  ['SENTENCE_TRAIN', [1,0,2], '2,1,3'], ['WORD_MATCH', [2,0,1], '3,1,2'],
  ['WORD_DEFENSE', [2], '3'], ['WORD_PUZZLE', [1,0,2,3,5,4], 'letter'],
]) {
  test('L15-01: ' + code + ' submits only selected tokens and owner sequence', async () => {
    const board = initialGame()
    let now = 0
    const sent = []
    const controls = bindGame(board, async (path, command, key) => {
      assert.equal(path, gameRoute)
      if (!command) return { data: { state: 'EMPTY' } }
      sent.push({ command, key })
      if (command.action === 'START') return { data: running(code) }
      return { data: { ...running(code), state:'FEEDBACK', challenge:undefined, seq:2,
        feedback:{ correct:code !== 'WORD_DEFENSE', late:code === 'WORD_DEFENSE', correction:'Owner correction' } } }
    }, () => now)
    await controls.refresh()
    await controls.send('START',code)
    assert.deepEqual(sent[0].command, { action:'START',gameCode:code })
    await controls.send('ANSWER')
    assert.equal(sent.length,1)
    controls.select(-1)
    controls.select(111)
    if (code === 'WORD_DEFENSE') {
      assert.equal(board.seconds, 20)
      now = 20100
      controls.tick()
      assert.equal(board.seconds,0)
      assert.equal(sent.length,1)
    }
    if (code === 'WORD_MATCH') {
      controls.select(0)
      controls.focus(1)
      controls.select(0)
      assert.deepEqual(board.pairs, [-1,0,-1])
      controls.reset()
    }
    if (code === 'WORD_PUZZLE') {
      controls.select(0)
      controls.select(5)
      controls.undo()
      assert.deepEqual(board.tiles,[0])
      controls.select(0)
      assert.deepEqual(board.tiles,[])
    }
    for (const index of sequence) controls.select(index)
    assert.equal(answerOf(board), expected)
    await Promise.all([controls.send('ANSWER'), controls.send('ANSWER')])
    assert.equal(sent.length,2)
    assert.deepEqual(sent[1].command, { action:'ANSWER',sessionId,expectedSeq:1,responseToken:expected })
    assert.notEqual(sent[0].key,sent[1].key)
    assert.equal(board.current.state, 'FEEDBACK')
    assert.equal(board.current.feedback.correction,'Owner correction')
    assert.equal(answerOf(board),undefined)
    assert.equal(board.current.feedback.late,code === 'WORD_DEFENSE')
  })
}

test('L15-01: retries reuse the exact idempotency key, conflicts re-read, owner changes fence replies', async () => {
  const board = initialGame(), attempts = []
  let unlock
  const controller = bindGame(board, async (_,command,key) => {
    attempts.push([command,key])
    if (attempts.length === 1) return { data: running() }
    if (attempts.length === 2) throw new Error('offline')
    if (attempts.length === 3) return { data: { ...running(),state:'PAUSED',seq:2,challenge:undefined } }
    if (attempts.length === 4) throw { status:409 }
    if (attempts.length === 5) return { data: { ...running(),seq:3 } }
    if (attempts.length === 6) throw { status:403 }
    return new Promise(resolve => { unlock = resolve })
  })
  await controller.refresh()
  controller.select(1)
  await controller.send('PAUSE')
  assert.equal(board.error,'failure')
  await controller.refresh()
  assert.deepEqual(attempts[1],attempts[2])
  assert.equal(board.current.state,'PAUSED')
  controller.select(2)
  assert.deepEqual(board.tiles,[1])
  await controller.send('RESUME')
  assert.equal(board.error,'stale')
  await controller.refresh()
  assert.deepEqual(attempts[4],[undefined,undefined])
  assert.equal(board.current.seq,3)
  await controller.send('ABANDON')
  assert.equal(attempts.length,5)
  await controller.abandon()
  assert.deepEqual(attempts[5][0],{action:'ABANDON',sessionId,expectedSeq:3})
  assert.equal(board.current,undefined)
  assert.equal(board.error,'denied')
  const pending = controller.refresh()
  controller.dispose()
  unlock({data:running()})
  await pending
  assert.equal(board.current,undefined)
})

test('L15-01: no local grade or settlement if a replay is stale or the action did not advance', async () => {
  const board = initialGame()
  const prompt = running('WORD_DEFENSE')
  const feedback = { ...prompt, state:'FEEDBACK', position:3, seq:6, correct:2, challenge:undefined,
    feedback:{correct:false,late:true,correction:'card'} }
  const saved = { ...feedback, state:'FINISHED',seq:7,feedback:undefined,passed:true,xp:0 }
  const responses = [feedback,feedback,saved,{ ...feedback,seq:5 }]
  const sent = []
  const controller = bindGame(board,async (_,command,key) => {
    sent.push({ command,key })
    return { data: responses.shift() }
  })
  await controller.refresh()
  await controller.send('NEXT')
  assert.equal(board.error,'failure')
  assert.equal(board.current.state,'FEEDBACK')
  assert.equal(board.current.xp,undefined)
  await controller.refresh()
  assert.deepEqual(sent[1], sent[2])
  assert.equal(board.current.state,'FINISHED')
  assert.equal(board.current.xp,0)
  assert.equal(board.current.correct,2)
  await controller.refresh()
  assert.equal(board.current.state,'FINISHED')
  assert.equal(board.error,'failure')
})
