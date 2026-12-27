import type { LocalTicketFiles,SupportConversation } from '../../contracts/generated/openapi'

// L46. A list projection only. The conversation still owns loading and
// acknowledging an exact reply. Never transfer a message or a file via a link.
const uuid=(id:unknown):id is string=>typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
const object=(raw:unknown):raw is Record<string,unknown>=>!!raw && typeof raw==='object' && !Array.isArray(raw)
export function replyTicket(value:unknown) { return uuid(value)?value:undefined }

// The file panel refreshes independently of the visible conversation. Only
// acknowledge a watermark that the learner could already read on this ticket.
export function visibleReply(ticketId:string,conversation:SupportConversation,summary?:LocalTicketFiles) {
  if(!summary?.latestReplyId || !uuid(summary.latestReplyId) || summary.unreadReplies<1
    || conversation.ticketId!==ticketId) return undefined
  const replies=conversation.messages.filter(message=>message.author==='SUPPORT_AGENT')
  if(replies.length<summary.unreadReplies || replies[replies.length-1]?.messageId!==summary.latestReplyId
    || replies.slice(-summary.unreadReplies).some(row=>!uuid(row.messageId)||!row.body?.trim())) return undefined
  return summary.latestReplyId
}

export function ticketReplyCount(raw:Record<string,unknown>):{unreadReplies?:number} {
  if (!('unreadReplies' in raw) && !('latestReplyId' in raw)) return {}
  const n=raw.unreadReplies
  if (!uuid(raw.ticketId) || raw.workflowVersion!=='TEXT_V1' || typeof n!=='number'
    || !Number.isSafeInteger(n) || n<0 || n>200
    || (n>0?!uuid(raw.latestReplyId):raw.latestReplyId!==undefined)) {
    throw new TypeError('Invalid support reply summary')
  }
  return { unreadReplies:n }
}

export type ReplyList = {
  rows:{ticketId:string;unreadReplies:number}[]
  cursor:string|null
  busy:boolean
  error?:'login'|'denied'|'unavailable'
}
export function initialReplies():ReplyList { return {rows:[],cursor:null,busy:false} }

export function bindReplies(state:ReplyList,get:(url:string)=>Promise<unknown>) {
  let epoch=0
  const seen=new Set<string>()
  function reset() {
    epoch++
    state.rows=[]
    state.cursor=null
    state.busy=false
    state.error=undefined
    seen.clear()
  }
  async function read(more=false) {
    if(state.busy || (more && !state.cursor)) return
    if(!more) reset()
    const current=++epoch
    state.busy=true
    const query=new URLSearchParams({pageSize:'20'})
    if(state.cursor) query.set('cursor',state.cursor)
    try {
      const raw=await get('/support/tickets?'+query.toString())
      if(current!==epoch) return
      if(!object(raw)||!object(raw.data)||!object(raw.meta)||!Array.isArray(raw.data.items)
        || raw.data.items.length>20 || typeof raw.meta.hasMore!=='boolean') throw new TypeError()
      const next=raw.meta.hasMore?raw.meta.nextCursor:null
      if(raw.meta.hasMore && (typeof next!=='string'||!next.length||next.length>2048||seen.has(next)
          ||raw.data.items.length===0)) throw new TypeError()
      const rows=new Map(state.rows.map(r=>[r.ticketId,r]))
      for(const row of raw.data.items) {
        if(!object(row)) throw new TypeError()
        const {unreadReplies}=ticketReplyCount(row)
        const ticketId=replyTicket(row.ticketId)
        if(row.workflowVersion==='TEXT_V1' && unreadReplies===undefined) throw new TypeError()
        if(ticketId && unreadReplies===0) rows.delete(ticketId)
        if(ticketId && unreadReplies) rows.set(ticketId,{ticketId,unreadReplies})
      }
      state.rows=[...rows.values()]
      state.cursor=typeof next==='string'?next:null
      if(state.cursor) seen.add(state.cursor)
    } catch(error) {
      if(current!==epoch) return
      const status=object(error)?error.status:undefined
      reset()
      state.error=status===401?'login':status===403?'denied':'unavailable'
    } finally {
      if(current===epoch) state.busy=false
    }
  }
  return {reset,read}
}
