import type { DailyPracticeArchive, DailyPracticeArchiveCommand, PracticeStudyTimeMonth } from '../../../contracts/generated/openapi'

type Status = 'idle'|'loading'|'empty'|'denied'|'login'|'error'|'invalid'|'conflict'|'ready'
export type ArchivePanel = {
  date:string; limit:string; status:Status; report?:DailyPracticeArchive; newest?:number; month?:number
  monthly?:PracticeStudyTimeMonth['learning']
}
type Client = (path:string, body?:DailyPracticeArchiveCommand, key?:string)=>Promise<unknown>
const archive = '/learning/stats/daily-archives'
const record = (value:unknown):value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value)
export const initialArchive = ():ArchivePanel=>({date:'',limit:'',status:'idle'})
export function shiftDay(day:string, offset:number) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return ''
  const ms=Date.parse(day+'T00:00:00.000Z')
  if (!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==day) return ''
  return new Date(ms+offset*86400000).toISOString().slice(0,10)
}

export function archivePanel(state:ArchivePanel, call:Client) {
  let version=0
  let intent:{serialized:string; key:string}|undefined
  function clear() {state.report=undefined;state.newest=undefined;intent=undefined}
  function fail(error:unknown,read:boolean) {
    const status=record(error)?Number(error.status):0
    state.status = status===401?'login':status===403?'denied':status===400?'invalid':
      status===409?'conflict':status===404&&read?'empty':'error'
    if (status===401||status===403) {clear();state.month=undefined;state.monthly=undefined}
  }
  async function start() {
    const current=++version
    state.status='loading'
    clear()
    state.monthly=undefined
    state.month=undefined
    try {
      const response = await call('/learning/stats/study-time?include=learning') as {data:PracticeStudyTimeMonth}
      if (version!==current) return
      const month=response?.data
      const last=month.days.at(-1)?.date
      if (month.policy!=='P1_SESSION_V1'||!last||!shiftDay(last,0)||!Number.isSafeInteger(month.creditedSeconds)
          ||month.creditedSeconds<0) throw new TypeError()
      const data=month.learning
      if (!data || !['READY','PARTIAL','EMPTY','NEVER_STUDIED','GENERATING'].includes(data.availability)
          || data.periodStart!==last.slice(0,8)+'01'||data.periodEndExclusive!==shiftDay(last,1)
          || ![data.newItems,data.reviewItems,data.accuracy].every(n=>n===null||(Number.isSafeInteger(n)&&n>=0))
          || (data.accuracy!==null && data.accuracy>100)) throw new TypeError()
      state.month=month.creditedSeconds
      state.monthly=data
      state.limit=state.date=shiftDay(last,-1)
      state.status='idle'
    } catch(error) { if (version===current) fail(error,false) }
  }
  async function request(date:string, number?:number, command?:DailyPracticeArchiveCommand) {
    if (state.status==='loading') return
    if (!shiftDay(date,0)||date>state.limit) {state.status='invalid';return}
    if (date!==state.date) clear()
    state.date=date
    const current=++version
    state.status='loading'
    try {
      const serialized=JSON.stringify(command)
      if (command&&intent?.serialized!==serialized) intent={serialized,key:crypto.randomUUID()}
      const path=command?archive:archive+'?date='+date+(number?'&version='+number:'')
      const raw=await call(path,command,command?intent?.key:undefined)
      if(version!==current)return
      const row=record(raw)&&record(raw.data)?raw.data:undefined
      if (!row||row.date!==date||row.sealed!==true||typeof row.reportVersion!=='number'
          ||!Number.isSafeInteger(row.reportVersion)||row.reportVersion<1
          ||(number!==undefined&&row.reportVersion!==number)
          ||(command&&row.reportVersion!==command.expectedVersion+1)
          ||typeof row.digest!=='string'||!/^[a-f0-9]{64}$/.test(row.digest)) throw new TypeError()
      state.report=row as DailyPracticeArchive
      if(number===undefined) state.newest=row.reportVersion
      state.status='ready'
      intent=undefined
    } catch(error) {
      if(version!==current)return
      fail(error,!command&&number===undefined)
      if((state.status as Status)==='empty') clear()
    }
  }
  return {
    start, read:()=>request(state.date), select:(day:string)=>request(day), change:(n:number)=>request(shiftDay(state.date,n)),
    previous:()=>state.report?.previousVersion?request(state.date,state.report.previousVersion):undefined,
    write:()=>{
      if (state.status!=='empty'&&!(state.status==='ready'&&state.report?.reportVersion===state.newest)) return
      const expected=state.report?.reportVersion??0
      return request(state.date,undefined,{date:state.date,reason:expected?'CORRECT':'SEAL',expectedVersion:expected})
    },
    retry:()=>intent&&state.status==='error'?request(state.date,undefined,JSON.parse(intent.serialized)):
      state.limit?request(state.date):start(),
    dispose:()=>{version++;clear();state.date=state.limit='';state.month=undefined;state.monthly=undefined;state.status='idle'},
  }
}
