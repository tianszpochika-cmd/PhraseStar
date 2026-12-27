import type { LocalSkillCommand, LocalSkillState, LocalSkillResult, LocalSkillRound } from '../../../contracts/generated/openapi'

type SkillError = 'denied' | 'stale' | 'unavailable' | 'invalid' | 'failure'
export type AccountState = {
  enabled: boolean
  busy: boolean
  seconds: number
  error?: SkillError
  state?: LocalSkillState
  lastSaved?: string
}
export const accountState = (): AccountState => ({enabled:false,busy:false,seconds:0})
export const skillsRoute = '/assessment/local-skills'
type Transport = (path: string, command?: LocalSkillCommand, key?: string) => Promise<unknown>
type RecordValue = Record<string, unknown>
type Spoken = NonNullable<LocalSkillState['speaking']>[number]
const isObject = (value: unknown): value is RecordValue => !!value && typeof value === 'object' && !Array.isArray(value)
const natural = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const attempt = (v: unknown): v is string => typeof v === 'string' && /^skill_[a-f0-9]{32}$/.test(v)
const paper = (v: unknown) => v === 'CET4' || v === 'CET6' || v === 'checkpoint'
const skill = (v: unknown) => v === 'grammar' || v === 'reading' || v === 'vocabulary'
const word = (v: unknown) => typeof v === 'string' && !!v.trim()
function activeRound(v: unknown): v is LocalSkillRound {
  return isObject(v) && attempt(v.attemptId) && paper(v.paper) && ['RUNNING','PAUSED'].includes(String(v.status))
    && natural(v.remainingMs) && v.remainingMs <= 180000
    && Array.isArray(v.selections) && v.selections.length === 4
    && v.selections.every(n => Number.isInteger(n) && n >= -1 && n <= 2)
    && Array.isArray(v.questions) && v.questions.length === 4
    && v.questions.every(q => isObject(q) && Object.keys(q).length === 3 && skill(q.skill) && word(q.stem)
      && Array.isArray(q.options) && q.options.length === 3 && q.options.every(word))
}
function result(v:unknown): v is LocalSkillResult {
  if (!isObject(v) || !attempt(v.attemptId) || !natural(v.completedAt) || v.materialVersion !== 'local-skills-v1') return false
  if (v.activity === 'DICTATION' || v.activity === 'WRITING') return natural(v.exerciseIndex) && v.exerciseIndex <= 2
    && typeof v.matched === 'boolean' && (v.activity === 'DICTATION' || v.reflection === 'again' || v.reflection === 'done')
  return paper(v.activity) && natural(v.correct) && v.correct <= 4 && v.total === 4 && typeof v.expired === 'boolean'
    && Array.isArray(v.weak) && v.weak.every(skill) && (v.review === undefined || Array.isArray(v.review)
      && v.review.length === 4 && v.review.every(q => isObject(q) && word(q.stem) && skill(q.skill)
        && word(q.reference) && typeof q.correct === 'boolean'))
}

function reflection(row:unknown):row is Spoken {
  return isObject(row) && Object.keys(row).length===6 && attempt(row.attemptId)
    && natural(row.completedAt) && row.completedAt>0 && row.materialVersion==='local-skills-v1'
    && natural(row.exerciseIndex) && row.exerciseIndex<3 && (row.activity==='REPEAT'||row.activity==='SHADOW')
    && (row.reflection==='done'||row.reflection==='again')
}

export function parseSkillState(raw:unknown): LocalSkillState {
  const value = isObject(raw) ? raw.data : null
  if (!isObject(value) || !natural(value.revision) || typeof value.unlocked !== 'boolean'
      || !Array.isArray(value.history) || value.history.length > 20 || !value.history.every(result)
      || (value.active !== undefined && !activeRound(value.active))) throw new Error('Invalid training response')
  const speaking=value.speaking
  if (speaking!==undefined && (!Array.isArray(speaking) || speaking.length>20 || !speaking.every(reflection)
      || new Set(speaking.map(row=>row.attemptId)).size!==speaking.length)) throw new Error('Invalid speaking response')
  return {revision:value.revision,unlocked:value.unlocked,history:value.history,active:value.active,
    ...(speaking===undefined?{}:{speaking})}
}

function issue(error: unknown): SkillError {
  const status = isObject(error) ? error.status : null
  if (status === 401 || status === 403) return 'denied'
  if (status === 409) return 'stale'
  if (status === 404 || status === 503) return 'unavailable'
  if (status === 422 || status === 400) return 'invalid'
  return 'failure'
}

/** A local UI clock only displays remaining time. The owner alone advances, pauses and settles an exam. */
export function bindSkillAccount(model:AccountState, request:Transport, now = () => Date.now()) {
  let generation = 0
  let restoredAt = 0
  let lastCheck = 0
  let pending: {command:LocalSkillCommand; key:string; saved?:()=>void} | undefined
  const live = (run:number) => generation === run && model.enabled
  async function execute() {
    if (!model.enabled || model.busy) return
    const run = generation
    model.busy = true
    model.error = undefined
    try {
      if (pending) {
        const response = await request(skillsRoute,pending.command,pending.key)
        if (!live(run)) return
        const receipt = isObject(response) ? response.data : null
        if (!isObject(receipt) || !attempt(receipt.attemptId)
          || receipt.revision !== pending.command.expectedRevision + 1) throw new Error('Invalid training receipt')
        model.lastSaved = receipt.attemptId
        pending.saved?.()
        pending = undefined
      }
      const snapshot = await request(skillsRoute)
      if (!live(run)) return
      const next = parseSkillState(snapshot)
      if (model.state && next.revision < model.state.revision) throw new Error('Stale training response')
      model.state = next
      restoredAt = lastCheck = now()
      model.seconds = Math.ceil((next.active?.remainingMs ?? 0)/1000)
    } catch (error) {
      if (!live(run)) return
      model.error = issue(error)
      if (model.error === 'denied') model.state = undefined
      if (model.error !== 'failure' && model.error !== 'unavailable') pending = undefined
    } finally {
      if (live(run)) model.busy = false
    }
  }
  function leave() {
    generation++
    pending = undefined
    model.enabled = model.busy = false
    model.state = model.lastSaved = model.error = undefined
    model.seconds = 0
  }
  async function enter() {
    if (model.enabled) return
    model.enabled = true
    await execute()
  }
  async function send(input:Omit<LocalSkillCommand,'expectedRevision'>,saved?:()=>void) {
    if (!model.enabled || !model.state || model.busy || model.error || pending) return
    pending = {command:{...input,expectedRevision:model.state.revision},key:crypto.randomUUID(),saved}
    model.lastSaved = undefined
    await execute()
  }
  async function forRound(action:'CHOOSE'|'PAUSE'|'RESUME'|'SUBMIT',question?:number,option?:number) {
    const round = model.state?.active
    if (round) await send({action,attemptId:round.attemptId,...(action === 'CHOOSE' ? {question,option} : {})})
  }
  async function tick() {
    const round = model.state?.active
    if (!round || !model.enabled || model.busy || model.error || round.status !== 'RUNNING') return
    const current = now()
    model.seconds = Math.ceil(Math.max(0,round.remainingMs - Math.max(0,current-restoredAt))/1000)
    if (current < restoredAt || current-lastCheck >= (model.seconds ? 15000 : 2500)) await execute()
  }
  async function reflect(sound:{recorded:boolean;heard:boolean;reflected:boolean;replaying:boolean;
    recordingId:number;index:number;shadow:boolean},reflection:'again'|'done') {
    if(!sound.recorded || !sound.heard || sound.reflected || sound.replaying || !sound.recordingId || model.state?.active)return
    const id=sound.recordingId
    await send({action:sound.shadow?'SHADOW':'REPEAT',exerciseIndex:sound.index,reflection},()=>{
      if(sound.recordingId===id)sound.reflected=true
    })
  }
  return {enter,leave,send,reflect,forRound,refresh:execute,tick}
}
