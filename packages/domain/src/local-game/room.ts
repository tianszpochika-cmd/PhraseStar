import type { LocalRoomCommand, LocalRoomPreset, LocalRoomSeat, LocalRoomView } from '../../../contracts/generated/openapi'

export const roomRoute = '/social/local/study-room'
export const presets: readonly LocalRoomPreset[] = ['CHEER_UP','STUDY_TOGETHER','CONGRATS','TRY_AGAIN','TONIGHT_20_MIN']
type RoomError = 'session' | 'denied' | 'stale' | 'rate' | 'invalid' | 'unavailable' | 'failure'
export type Studio = {
  view?: LocalRoomView
  pending: boolean
  seconds: number
  target?: LocalRoomSeat
  error?: RoomError
}
export const initialStudio = (): Studio => ({ pending:false, seconds:0 })
export const staleTarget = (s:Studio) => Boolean(s.target && !s.view?.seats.some(seat =>
  seat.status === 'OCCUPIED' && seat.seatIndex === s.target?.seatIndex && seat.version === s.target?.version))
const object = (value: unknown): value is Record<string,unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const natural = (value:unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const exact = (item:Record<string,unknown>, allowed:string[]) => Object.keys(item).every(key => allowed.includes(key))
export const countdown = (seconds:number) =>
  String(Math.floor(seconds/60)).padStart(2,'0') + ':' + String(seconds % 60).padStart(2,'0')

export function parseRoom(raw: unknown): LocalRoomView {
  const value = object(raw) ? raw.data : null
  if (!object(value) || !exact(value,['open','seats','visit','focus','signals']) || typeof value.open !== 'boolean'
    || !Array.isArray(value.seats) || value.seats.length !== (value.open ? 20 : 0)
    || !value.seats.every((seat,i) => object(seat) && exact(seat,['seatIndex','version','status'])
      && seat.seatIndex === i + 1 && natural(seat.version) && ['FREE','OCCUPIED','SELF'].includes(String(seat.status)))
    || !Array.isArray(value.signals) || value.signals.length > 6 || !value.signals.every(item =>
      object(item) && exact(item,['presetCode','self','directed']) && presets.some(p => p === item.presetCode)
      && typeof item.self === 'boolean' && typeof item.directed === 'boolean')) throw new Error('Invalid local room')
  const owned = value.seats.filter(s => s.status === 'SELF')
  const { visit,focus } = value
  if (visit === undefined) {
    if (owned.length || focus !== undefined || value.signals.length) throw new Error('Invalid visitor view')
  } else if (!object(visit) || !exact(visit,['seatIndex','leaseId','leaseVersion','remainingSeconds'])
      || typeof visit.leaseId !== 'string' || !/^lease_[a-f0-9-]{36}$/.test(visit.leaseId)
      || owned.length !== 1 || owned[0].seatIndex !== visit.seatIndex || owned[0].version !== visit.leaseVersion
      || !natural(visit.remainingSeconds) || visit.remainingSeconds > 90) throw new Error('Invalid lease')
  if (focus !== undefined && (!object(focus) || !exact(focus,['focusId','version','minutes','state','elapsedSeconds','qualifiedSeconds'])
      || typeof focus.focusId !== 'string' || !/^focus_[a-f0-9-]{36}$/.test(focus.focusId)
      || !natural(focus.version) || focus.version < 1 || (focus.minutes !== 25 && focus.minutes !== 45)
      || !['RUNNING','PAUSED','COMPLETED'].includes(String(focus.state))
      || !natural(focus.elapsedSeconds) || !natural(focus.qualifiedSeconds)
      || focus.elapsedSeconds > focus.minutes * 60 || focus.qualifiedSeconds > focus.elapsedSeconds))
    throw new Error('Invalid focus time')
  return value as LocalRoomView
}

type Transport = (path:string, command?:LocalRoomCommand, key?:string) => Promise<unknown>
export function bindStudio(s:Studio, request:Transport, now = () => Date.now()) {
  let stopped = false, syncedAt = 0, refreshedAt = 0, secondsLeft = 0
  let sent: { body:LocalRoomCommand; key:string } | undefined

  async function sync() {
    if (s.pending || stopped) return
    s.pending = true
    s.error = undefined
    try {
      if (sent) {
        const receipt = await request(roomRoute,sent.body,sent.key)
        if (stopped) return
        if (!object(receipt) || !object(receipt.data) || receipt.data.accepted !== true
          || typeof receipt.data.replayed !== 'boolean') throw new Error('Room command not confirmed')
        if (sent.body.action === 'PRESET') s.target = undefined
        sent = undefined
      }
      const next = parseRoom(await request(roomRoute))
      if (stopped) return
      if (!next.visit || next.visit.leaseId !== s.view?.visit?.leaseId) s.target = undefined
      s.view = next
      syncedAt = now()
      refreshedAt = syncedAt - (90 - (next.visit?.remainingSeconds ?? 90)) * 1000
      secondsLeft = next.focus ? next.focus.minutes * 60 - next.focus.elapsedSeconds : 0
      s.seconds = secondsLeft
    } catch (e) {
      if (stopped) return
      const code = object(e) ? e.status : undefined
      s.error = code === 401 ? 'session' : code === 403 ? 'denied' : code === 409 ? 'stale' : code === 429 ? 'rate'
        : code === 400 || code === 422 ? 'invalid' : code === 404 || code === 503 ? 'unavailable' : 'failure'
      if (s.error !== 'failure' && code !== 503) sent = undefined
      s.view = s.target = undefined
    } finally { if (!stopped) s.pending = false }
  }

  function send(action:LocalRoomCommand['action'], option?:LocalRoomPreset | number) {
    const room = s.view
    if (stopped || s.pending || !room || s.error || sent) return
    const body:LocalRoomCommand = { action }
    if (action === 'INIT') {
      if (room.open) return
    } else if (action === 'JOIN') {
      const seat = room.seats.find(item => item.seatIndex === option)
      if (!seat || seat.status !== 'FREE' || room.visit) return
      body.seatIndex = seat.seatIndex
      body.expectedSeatVersion = seat.version
    } else {
      if (!room.visit) return
      body.leaseId = room.visit.leaseId
      body.leaseVersion = room.visit.leaseVersion
      switch (action) {
        case 'START':
          if ((option !== 25 && option !== 45) || room.focus && room.focus.state !== 'COMPLETED') return
          body.minutes = option
          break
        case 'PAUSE': case 'RESUME': case 'FINISH':
          if (!room.focus || room.focus.state === 'COMPLETED'
            || (action === 'PAUSE' && room.focus.state !== 'RUNNING')
            || (action === 'RESUME' && room.focus.state !== 'PAUSED')) return
          body.focusId = room.focus.focusId
          body.expectedFocusVersion = room.focus.version
          break
        case 'PRESET':
          if (typeof option !== 'string' || !presets.includes(option) || staleTarget(s)) return
          body.presetCode = option
          if (s.target) {
            body.targetSeatIndex = s.target.seatIndex
            body.targetSeatVersion = s.target.version
          }
          break
      }
    }
    sent = { body, key:crypto.randomUUID() }
    return sync()
  }
  function seat(item:LocalRoomSeat) {
    if (s.pending || !s.view || stopped) return
    if (!s.view.visit) return send('JOIN',item.seatIndex)
    if (item.status === 'OCCUPIED') s.target = s.target?.seatIndex === item.seatIndex &&
      s.target.version === item.version ? undefined : item
  }
  function tick() {
    if (stopped || s.pending || s.error || !s.view?.open) return
    const current = now()
    if (current < syncedAt) return sync()
    if (s.view.focus?.state === 'RUNNING') {
      s.seconds = Math.max(0,secondsLeft - Math.floor((current-syncedAt)/1000))
      if (!s.seconds) return send('FINISH')
    }
    if (s.view.visit && current - refreshedAt >= 30000) return send('HEARTBEAT')
    if (current - syncedAt >= 5000) return sync()
  }
  function dispose() {
    stopped = true
    sent = undefined
    s.target = s.view = undefined
    s.pending = false
  }
  return { send,seat,sync,tick,dispose }
}
