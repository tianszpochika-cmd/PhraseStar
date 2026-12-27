import type { reviewReminders } from './review-reminders'

type Notice = 'reminderVocabulary' | 'reminderDenied' | 'reminderError' | ''
type Context = {
  service: Pick<ReturnType<typeof reviewReminders>,'consent'|'refresh'>
  today: () => Promise<unknown>
  inbox: () => Promise<unknown>
  active: () => boolean
  announce: (key: Notice) => void
}

const record=(v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v)
const windowMs=60_000

// One poll per minute while a signed-in Today page is visible. No persistent
// credentials, no local completion decisions and no browser-selected due date.
export function activeReview({service,today,inbox,active,announce}:Context) {
  let epoch=0,busy=false,stamp='',stopped=false,timer:ReturnType<typeof setInterval>|undefined
  function clear() {
    epoch++
    if(timer!==undefined)clearInterval(timer)
    timer=undefined
    stamp=''
    stopped=true
    busy=false
    announce('')
  }
  async function poll() {
    if(stopped||busy||!active())return
    busy=true
    const generation=epoch
    const current=()=>generation===epoch && !stopped && active()
    try {
      const choice=await service.consent()
      if(!current())return
      if(!choice.available || !choice.srsAvailable || !choice.granted || !choice.includeSrs) {
        clear()
        return
      }
      const payload=await today()
      if(!current())return
      const q=record(payload)?payload.data:undefined
      if(!record(q)||!Array.isArray(q.items))throw Error('invalid study queue')
      const due=q.items.filter(t=>record(t)&&t.arrangement==='DUE'&&t.budgetLane==='REVIEW_REPAIR'
        && t.taskType==='VOCABULARY_REVIEW' && t.stage!=='NEW' && typeof t.practiceTaskId==='string')
      if(!due.length) {
        stamp=''
        announce('')
        return
      }
      const key=JSON.stringify([choice.version,...due.map(t=>[t.practiceTaskId,t.dueAt])])
      if(key!==stamp) {
        const outcome=await service.refresh(choice)
        if(!current())return
        if(outcome!=='reminderUpdated') {
          announce('')
          return
        }
        stamp=key
      }
      const rows=await inbox()
      if(!current())return
      if(!Array.isArray(rows))throw Error('invalid inbox')
      const unread=rows.some(r=>record(r)&&typeof r.messageId==='string'
        && /^lr-srs-[a-f0-9-]{36}$/.test(r.messageId) && r.read===false)
      announce(unread?'reminderVocabulary':'')
    } catch(error) {
      if(!current())return
      if(record(error) && (error.status===401 || error.status===403)) {
        clear()
        announce('reminderDenied')
      } else announce('reminderError')
    } finally { if(generation===epoch)busy=false }
  }
  function start() {
    clear()
    stopped=false
    void poll()
    timer=setInterval(()=>{ void poll() },windowMs)
  }
  return {start,poll,clear}
}
