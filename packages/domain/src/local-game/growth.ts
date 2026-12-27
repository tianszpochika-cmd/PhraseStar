import type { LocalGrowthCommand, LocalGrowthView } from '../../../contracts/generated/openapi'
import { gameCodes, type LocalGameCode } from './session'

export type GrowthState = {
  current?: LocalGrowthView
  busy: boolean
  error?: 'session' | 'denied' | 'stale' | 'unavailable' | 'invalid' | 'failure' | 'rate'
}
export const initialGrowth = (): GrowthState => ({ busy:false })
export const growthRoute = '/games/local/growth'
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const natural = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const day = (value:unknown):value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const codes = ['FIRST','ALL_FOUR','THREE_DAYS']
const outfits = ['STARTER','RANGER','PILOT']
const rooms = ['DESK','GARDEN','ORBIT']
function inventory(raw:unknown, allowed:string[]) {
  return Array.isArray(raw) && raw.length === allowed.length && raw.every((item,i) =>
    object(item) && item.item === allowed[i] && natural(item.requiredXp))
}
function rank(value:unknown) {
  return object(value) && Object.keys(value).length === 3
    && typeof value.alias === 'string' && /^P-[A-F0-9]{12}$/.test(value.alias)
    && natural(value.xp) && typeof value.self === 'boolean'
}
function award(value:unknown) {
  return object(value) && Object.keys(value).length === 5
    && day(value.day) && gameCodes.some(code => code === value.gameCode)
    && value.awardId === String(value.day) + ':' + String(value.gameCode)
    && natural(value.xp) && value.xp > 0 && typeof value.revoked === 'boolean'
}

export function missionReversed(profile:LocalGrowthView,code:LocalGameCode) {
  return profile.awards.some(award=>award.day===profile.missions?.studyDay && award.gameCode===code && award.revoked)
}

// Dates are Beijing calendar labels owned by the service. Checking the label
// as UTC avoids shifting it into another day on devices in western time zones.
function validMissions(raw:unknown,profile:LocalGrowthView) {
  if (!object(raw) || Object.keys(raw).length!==5 || !day(raw.studyDay)
    || raw.policy!=='LOCAL_GAME_TASKS_V1' || raw.weeklyTarget!==3
    || !Array.isArray(raw.daily) || raw.daily.length!==3
    || !Array.isArray(raw.achievements) || raw.achievements.length!==3) return false
  const stamp=Date.parse(raw.studyDay)
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10)!==raw.studyDay) return false
  const sinceMonday=(new Date(stamp).getUTCDay()+6)%7
  if (new Date(stamp-sinceMonday*86400000).toISOString().slice(0,10)!==profile.weekStart
    || profile.activeDays>sinceMonday+1 || new Set(profile.badges).size!==profile.badges.length) return false
  const today=new Set<LocalGameCode>(profile.today)
  const live=profile.awards.filter(award=>!award.revoked)
  const clears=live.filter(award=>award.day===raw.studyDay)
  if (clears.length!==today.size || clears.some(row=>!today.has(row.gameCode))
    || new Set(profile.awards.map(row=>row.awardId)).size!==profile.awards.length
    || profile.awards.some(row=>row.day>String(raw.studyDay))) return false
  const daily=new Set<string>()
  for(const task of raw.daily) {
    if(!object(task) || Object.keys(task).length!==2 || !gameCodes.some(code=>code===task.gameCode)
      || daily.has(String(task.gameCode))
      || task.completed!==profile.today.some(code=>code===task.gameCode)) return false
    daily.add(String(task.gameCode))
  }
  const visibleKinds=new Set(live.map(row=>row.gameCode)).size
  const medals=new Set<string>()
  for(const mark of raw.achievements) {
    if(!object(mark) || Object.keys(mark).length!==4 || typeof mark.code!=='string' || !codes.includes(mark.code)
      || medals.has(mark.code) || !natural(mark.progress) || !natural(mark.target)
      || mark.target!==(mark.code==='FIRST'?1:mark.code==='ALL_FOUR'?4:3)
      || mark.progress>mark.target || mark.earned!==(mark.progress===mark.target)
      || mark.earned!==profile.badges.some(code=>code===mark.code)) return false
    if(mark.code==='FIRST' && mark.progress!==Number(profile.xp>0)) return false
    if(mark.code==='THREE_DAYS' && mark.progress!==Math.min(profile.best,3)) return false
    // The server derives all-four from all time, not just the last 20 rows.
    if(mark.code==='ALL_FOUR' && (mark.progress<visibleKinds
      || (profile.awards.length<20 && mark.progress!==visibleKinds))) return false
    medals.add(mark.code)
  }
  return true
}

export function parseGrowth(raw: unknown): LocalGrowthView {
  const data = object(raw) ? raw.data : null
  if (!object(data) || !natural(data.revision) || !natural(data.xp) || !natural(data.level) || data.level < 1
    || !natural(data.streak) || !natural(data.best) || data.best < data.streak || !day(data.weekStart)
    || !natural(data.thisWeek) || data.thisWeek > data.xp || !natural(data.activeDays) || data.activeDays > 7
    || !Array.isArray(data.today) || data.today.length > 4 || new Set(data.today).size !== data.today.length
    || !data.today.every(code => gameCodes.includes(code))
    || !Array.isArray(data.badges) || !data.badges.every(badge => codes.includes(badge))
    || !outfits.includes(String(data.outfit)) || !rooms.includes(String(data.room))
    || !inventory(data.outfits,outfits) || !inventory(data.rooms,rooms)
    || !Array.isArray(data.awards) || data.awards.length > 20 || !data.awards.every(award)
    || !Array.isArray(data.ranking) || data.ranking.length > 10 || !data.ranking.every(rank)
    || typeof data.joined !== 'boolean' || (!data.joined && data.ranking.length)
    || ('missions' in data && !validMissions(data.missions,data as LocalGrowthView)))
    throw new Error('Invalid practice growth response')
  return data as LocalGrowthView
}

type Transport = (path: string, command?: LocalGrowthCommand, key?: string) => Promise<unknown>
export function bindGrowth(board: GrowthState, request: Transport) {
  let disposed = false
  let pending: { command:LocalGrowthCommand; key:string } | undefined
  let minimum = 0
  let lastObservedDay = ''
  async function refresh() {
    if (disposed || board.busy) return
    board.busy = true
    board.error = undefined
    try {
      if (pending) {
        const raw = await request(growthRoute,pending.command,pending.key)
        if (disposed) return
        if (!object(raw) || !object(raw.data) || raw.data.revision !== pending.command.expectedRevision + 1)
          throw new Error('Invalid receipt')
        minimum = raw.data.revision
        pending = undefined
      }
      const response = parseGrowth(await request(growthRoute))
      if (disposed) return
      if (response.revision < minimum) throw new Error('Unconfirmed progress')
      minimum = response.revision
      board.current = response
    } catch (error) {
      if (disposed) return
      const status = object(error) ? error.status : null
      board.error = status === 401 ? 'session' : status === 403 ? 'denied' : status === 409 ? 'stale' : status === 429 ? 'rate'
        : status === 404 || status === 503 ? 'unavailable' : status === 400 || status === 422 ? 'invalid' : 'failure'
      if (board.error !== 'failure' && status !== 503 && status !== 429) pending = undefined
      board.current = undefined
    } finally { if (!disposed) board.busy = false }
  }
  function update(input:Omit<LocalGrowthCommand,'expectedRevision'>) {
    if (disposed || board.busy || board.error || pending || !board.current) return
    pending = { command:{...input,expectedRevision:board.current.revision},key:crypto.randomUUID() }
    return refresh()
  }
  // A device clock can request one read at a day boundary. It cannot choose
  // the challenge set, acknowledge a pending write or award a completion.
  function checkDay(now=Date.now()) {
    if (disposed || pending || board.busy || board.error || !board.current?.missions) return
    const current=new Date(now+8*3600000).toISOString().slice(0,10)
    if (board.current.missions.studyDay===current) { lastObservedDay=''; return }
    if (lastObservedDay===current) return
    lastObservedDay=current
    return refresh()
  }
  function dispose() {
    disposed = true
    board.current = pending = undefined
    board.busy = false
  }
  return { refresh,checkDay,update,dispose }
}
