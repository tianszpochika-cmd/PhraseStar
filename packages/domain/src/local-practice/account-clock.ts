import type { Post, BoundaryStore } from './activity-recovery'
import type { PracticeActivitySignal } from '../../../contracts/generated/openapi'

export type TimerState = 'idle' | 'active' | 'paused' | 'offline' | 'unconfirmed' | 'stopped'
export type TimerView = { status: TimerState, seconds: number }
type Kind = PracticeActivitySignal['kind']

// There is no client duration or wall time in the protocol. The display reflects only
// credited receipts. A resumed connection flushes the missed boundary, never a
// synthetic series of offline heartbeats. A tab owns exactly one stream per round.
export function accountClock(view: TimerView, practiceRef: string, stream: string, post: Post,
                             isOwner: () => boolean, now = Date.now, store?: BoundaryStore) {
  let sequence = 0
  let interrupted = false
  let reconnecting: Promise<void> | undefined
  let activeAt = 0
  let ended = false
  let queue: PracticeActivitySignal[] = []
  let pending: Promise<void> | undefined
  async function drain() {
    while (queue.length && isOwner()) {
      const signal = queue[0]!
      try {
        const result = await post(signal, 'study-' + stream + '-' + signal.sequence, interrupted)
        if (!isOwner() || queue[0] !== signal) return
        if (result.policy !== 'P1_SESSION_V1' || result.sequence !== signal.sequence ||
            !Number.isInteger(result.creditedSeconds) || result.creditedSeconds < 0 || result.creditedSeconds > 15)
          throw new Error('Invalid study receipt')
        view.seconds += result.creditedSeconds
        queue.shift()
        if (interrupted) store?.save(queue)
      } catch {
        if (isOwner() && queue[0] === signal) {
          view.status = 'unconfirmed'
          interrupt()
        }
        return
      }
    }
  }
  function flush() {
    if (!pending && queue.length && isOwner()) pending = drain().finally(() => { pending = undefined })
    return pending ?? Promise.resolve()
  }
  function enqueue(kind: Kind) {
    queue.push({practiceRef,stream,kind,sequence:++sequence})
  }
  function interrupt() {
    if (!interrupted && sequence) {
      if (!ended) enqueue('OFFLINE')
      interrupted = true
    }
    if (interrupted) store?.save(queue)
  }
  function pause(reason: 'BLUR' | 'PAUSE' = 'PAUSE') {
    if (!ended && view.status === 'active') {
      view.status = 'paused'
      enqueue(reason)
      return flush()
    }
    return Promise.resolve()
  }
  const canResume = () => !ended && isOwner() && view.status !== 'active'
  function reconnect() {
    if (!reconnecting) reconnecting = (async () => {
      if (!canResume()) return
      try {
        if (store) await store.reconcile(post, () => !ended && isOwner())
        if (queue.length) await flush()
        if (canResume() && !queue.length && view.status !== 'idle') view.status = 'paused'
      } catch {
        if (canResume()) view.status = 'unconfirmed'
      }
    })().finally(() => { reconnecting = undefined })
    return reconnecting
  }
  async function resume() {
    if (!canResume()) return
    await reconnect()
    if (queue.length || !canResume() || view.status === 'unconfirmed') return
    interrupted = false
    activeAt = now()
    view.status = 'active'
    enqueue('INTERACTION')
    await flush()
  }
  function offline() {
    if (ended || !sequence) return
    view.status = 'offline'
    interrupt()
  }
  function tick(foreground: boolean) {
    if (ended || view.status !== 'active') return
    if (!foreground || now()-activeAt >= 60000 || now() < activeAt) return pause('BLUR')
    if (!queue.length) enqueue('HEARTBEAT')
    return flush()
  }
  function interact() {
    if (!ended && view.status === 'active' && now() - activeAt >= 1000 && !queue.length) {
      activeAt = now()
      enqueue('INTERACTION')
      return flush()
    }
  }
  function stop() {
    if (!ended && sequence > 0 && isOwner()) {
      enqueue('STOP')
      if (interrupted) store?.save(queue)
    }
    ended = true
    view.status = 'stopped'
    return flush()
  }
  function discard() { ended = true; queue = []; store?.save(queue); view.status = 'stopped' }
  return { pause, resume, offline, reconnect, tick, interact, stop, discard }
}
