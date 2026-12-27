export type CoursePoints = { busy:boolean, xp?:number, streak?:number, error?:'session'|'denied'|'rate'|'failure' }
export function bindCoursePoints(view:CoursePoints,subject:()=>string|undefined|null, read:()=>Promise<unknown>) {
  let closed=false
  const owner=subject()
  const current=()=>!closed && !!owner && owner===subject()
  const object=(v:unknown):v is Record<string,unknown>=>v!==null && typeof v==='object' && !Array.isArray(v)
  async function refresh() {
    if(!current() || view.busy) return
    view.busy=true
    view.error=undefined
    view.xp=view.streak=undefined
    try {
      const payload=await read()
      if (!current()) return
      const value=object(payload)&&'data' in payload?payload.data:payload
      if(!object(value)||value.subjectRef!==owner||value.featureEnabled!==true) throw Error('Missing owner summary')
      const {serverScore,streakDays}=value
      if(typeof serverScore!=='number'||!Number.isSafeInteger(serverScore)||serverScore<0
        || typeof streakDays!=='number'||!Number.isSafeInteger(streakDays)||streakDays<0) throw Error('Invalid summary')
      view.xp=serverScore
      view.streak=streakDays
    } catch(error) {
      if(!current())return
      const status=object(error)?Number(error.status):0
      view.error=status===401?'session':status===403?'denied':status===429?'rate':'failure'
    } finally {if(current())view.busy=false}
  }
  return { refresh,dispose(){closed=true;view.xp=view.streak=undefined} }
}
