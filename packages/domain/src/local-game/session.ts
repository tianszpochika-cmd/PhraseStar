import type { LocalGameCode, LocalGameCommand, LocalGameView } from '../../../contracts/generated/openapi'

export type { LocalGameCode }
export const gameCodes: readonly LocalGameCode[] = ['SENTENCE_TRAIN', 'WORD_MATCH', 'WORD_DEFENSE', 'WORD_PUZZLE']
export const gameRoute = '/games/local/rounds'
type Failure = 'session' | 'denied' | 'stale' | 'invalid' | 'unavailable' | 'failure' | 'rate'
export interface GameBoard {
  current?: LocalGameView
  busy: boolean
  confirm: boolean
  error?: Failure
  tiles: number[]
  pairs: number[]
  focus: number
  seconds: number
}
type Transport = (path: string, command?: LocalGameCommand, key?: string) => Promise<unknown>
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const natural = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 1024
const words = (value: unknown): value is string[] => Array.isArray(value) && value.every(text)
const game = (value: unknown): value is LocalGameCode => gameCodes.some(code => code === value)

/** Fail closed on missing round ownership, unreleased feedback or an unplayable challenge. */
export function parseGame(raw: unknown): LocalGameView {
  const view = object(raw) ? raw.data : null
  if (!object(view) || Object.keys(view).some(key => !['state', 'sessionId', 'gameCode', 'seq', 'total',
    'position', 'correct', 'challenge', 'feedback', 'passed', 'xp'].includes(key))) throw new Error('Invalid game response')
  if (view.state === 'EMPTY') return { state: 'EMPTY' }
  if (!game(view.gameCode) || !text(view.sessionId) || !/^round_[a-f0-9]{32}$/.test(view.sessionId)
    || !natural(view.seq) || view.seq < 1 || !natural(view.correct) || view.correct > 3 || view.total !== 3
    || !natural(view.position) || view.position < 1 || view.position > 3) throw new Error('Invalid game round')
  const { challenge: q, feedback: result } = view
  if ((view.state !== 'RUNNING' && q != null) || (view.state !== 'FEEDBACK' && result != null)
    || (view.state !== 'FINISHED' && (view.xp != null || view.passed != null))) throw new Error('Premature game facts')
  if (view.state === 'RUNNING') {
    if (!object(q) || !text(q.itemCode) || typeof q.instruction !== 'string'
        || !words(q.labels) || q.labels.length < 2 || q.labels.length > 64 || result != null
        || Object.keys(q).some(k => !['itemCode', 'labels', 'instruction', 'words', 'remainingMs'].includes(k)))
      throw new Error('Invalid challenge')
    switch (view.gameCode) {
      case 'SENTENCE_TRAIN':
        if (q.labels.length > 5) throw new Error('Invalid carriages')
        break
      case 'WORD_MATCH':
        if (q.labels.length !== 3 || !words(q.words) || q.words.length !== 3) throw new Error('Invalid pairs')
        break
      case 'WORD_DEFENSE':
        if (q.labels.length !== 3 || !natural(q.remainingMs) || q.remainingMs > 20000 || !text(q.instruction))
          throw new Error('Invalid timer')
        break
      case 'WORD_PUZZLE':
        if (!text(q.instruction) || !q.labels.every(tile => /^[a-z]$/.test(tile))) throw new Error('Invalid puzzle')
    }
  } else if (view.state === 'FEEDBACK') {
    if (!object(result) || typeof result.correct !== 'boolean' || typeof result.late !== 'boolean'
        || result.correct && result.late || !text(result.correction)) throw new Error('Missing feedback')
  } else if (view.state === 'FINISHED') {
    if (typeof view.passed !== 'boolean' || view.xp != null && !natural(view.xp)) throw new Error('Missing settlement')
  } else if (view.state !== 'PAUSED' && view.state !== 'ABANDONED') throw new Error('Invalid game state')
  return view as LocalGameView
}

export function initialGame(): GameBoard {
  return { busy: false, confirm: false, tiles: [], pairs: [-1, -1, -1], focus: 0, seconds: 0 }
}
export function answerOf(s: GameBoard): string | undefined {
  const round = s.current
  if (round?.state !== 'RUNNING' || !round.challenge) return
  const labels = round.challenge.labels
  const values = round.gameCode === 'WORD_MATCH' ? s.pairs : s.tiles
  const required = round.gameCode === 'WORD_DEFENSE' ? 1 : labels.length
  if (values.length !== required || new Set(values).size !== required
    || !values.every(index => natural(index) && index < labels.length)) return
  if (round.gameCode === 'WORD_PUZZLE') return values.map(index => labels[index]).join('')
  return values.map(index => index + 1).join(',')
}
function failure(error: unknown): Failure {
  const status = object(error) ? error.status : undefined
  if (status === 401) return 'session'
  if (status === 403) return 'denied'
  if (status === 409) return 'stale'
  if (status === 429) return 'rate'
  if (status === 404 || status === 503) return 'unavailable'
  if (status === 400 || status === 422) return 'invalid'
  return 'failure'
}

/** UI choices never encode grades, elapsed time, identity or XP. Only the server may advance a round. */
export function bindGame(s: GameBoard, transport: Transport, now = () => performance.now()) {
  let disposed = false
  let clockStart = 0
  let pending: { command: LocalGameCommand; key: string } | undefined
  const interactive = () => !disposed && !s.busy && !s.confirm && !s.error && s.current?.state === 'RUNNING'
  function clear() {
    s.tiles = []
    s.pairs = [-1, -1, -1]
    s.focus = 0
  }
  function select(index: number) {
    if (!interactive() || !natural(index) || !s.current?.challenge?.labels[index]) return
    switch (s.current.gameCode) {
      case 'WORD_DEFENSE':
        s.tiles = [index]
        break
      case 'WORD_MATCH': {
        const held = s.pairs.indexOf(index)
        if (held >= 0) s.pairs[held] = -1
        if (held !== s.focus) s.pairs[s.focus] = index
        const empty = s.pairs.indexOf(-1)
        if (empty >= 0) s.focus = empty
        break
      }
      default: {
        const found = s.tiles.indexOf(index)
        if (found < 0) s.tiles.push(index)
        else s.tiles.splice(found, 1)
      }
    }
  }
  function focus(index: number) {
    if (interactive() && natural(index) && index < 3 && s.current?.gameCode === 'WORD_MATCH') s.focus = index
  }
  function tick() {
    if (disposed || s.current?.state !== 'RUNNING' || s.current.gameCode !== 'WORD_DEFENSE') return
    const elapsed = Math.max(0, now() - clockStart)
    s.seconds = Math.ceil(Math.max(0, (s.current.challenge?.remainingMs ?? 0) - elapsed) / 1000)
  }
  async function execute() {
    if (disposed || s.busy) return
    s.busy = true
    s.error = undefined
    s.confirm = false
    const request = pending
    try {
      const view = parseGame(await transport(gameRoute, request?.command, request?.key))
      if (disposed) return
      const prior = s.current
      const same = prior?.sessionId && prior.sessionId === view.sessionId
      if (request) {
        const action = request.command.action
        const expected = { START:'RUNNING', PAUSE:'PAUSED', RESUME:'RUNNING', ABANDON:'ABANDONED',
          ANSWER:'FEEDBACK', NEXT:prior?.position === prior?.total ? 'FINISHED' : 'RUNNING' }[action]
        if (view.state !== expected || (action === 'START'
          ? view.gameCode !== request.command.gameCode || view.seq !== 1 || same
          : !same || view.gameCode !== prior?.gameCode || view.seq !== (prior?.seq ?? 0) + 1))
          throw new Error('Unconfirmed game action')
      } else if (same && (view.seq ?? 0) < (prior?.seq ?? 0)) throw new Error('Stale game response')
      if (!same || prior?.position !== view.position || !['RUNNING','PAUSED'].includes(view.state)) clear()
      pending = undefined
      s.current = view
      clockStart = now()
      s.seconds = 0
      tick()
    } catch (e) {
      if (disposed) return
      s.error = failure(e)
      if (!['failure','unavailable','rate'].includes(s.error)) pending = undefined
      if (s.error === 'session' || s.error === 'denied') { s.current = undefined; clear() }
    } finally {
      if (!disposed) s.busy = false
    }
  }
  function send(action: Exclude<LocalGameCommand['action'], 'ABANDON'>, code?: LocalGameCode) {
    const round = s.current
    if (disposed || !round || s.busy || s.error || pending) return
    let command: LocalGameCommand
    if (action === 'START') {
      if (!game(code) || !['EMPTY','FINISHED','ABANDONED'].includes(round.state)) return
      command = { action, gameCode: code }
    } else {
      if (!round.sessionId || !round.seq) return
      if (s.confirm || round.state !== ({ PAUSE: 'RUNNING', ANSWER: 'RUNNING', RESUME: 'PAUSED', NEXT: 'FEEDBACK' })[action]) return
      command = { action, sessionId: round.sessionId, expectedSeq: round.seq }
      if (action === 'ANSWER') {
        const value = answerOf(s)
        if (!value) return
        command.responseToken = value
      }
    }
    pending = { command, key: crypto.randomUUID() }
    return execute()
  }
  function abandon() {
    const round = s.current
    if (disposed || s.busy || s.error || pending || !round?.sessionId || !round.seq
      || !['RUNNING','PAUSED','FEEDBACK'].includes(round.state)) return
    pending = { command: { action:'ABANDON',sessionId:round.sessionId,expectedSeq:round.seq }, key:crypto.randomUUID() }
    return execute()
  }
  function dispose() {
    disposed = true
    pending = undefined
    s.current = undefined
    s.busy = false
    clear()
  }
  return { select, focus, tick, send, abandon, refresh: execute, dispose,
    reset: () => { if (interactive()) clear() },
    undo: () => { if (interactive()) s.tiles.pop() },
  }
}
