import type { LocalMailboxCommand,LocalMailboxStatus } from '../../../contracts/generated/openapi'

export type MailboxView = {
  state: LocalMailboxStatus['status'] | 'LOADING' | 'OFFLINE' | 'FORBIDDEN' | 'SIGNED_OUT' | 'CONFLICT' | 'INVALID'
  busy: boolean
  retry: boolean
}
type Client = (body?: LocalMailboxCommand, key?: string) => Promise<{data:LocalMailboxStatus}>
export const mailboxRoute='/iam/local-email-confirmation'
export const mailboxView=():MailboxView=>({state:'LOADING',busy:false,retry:false})
const statuses: LocalMailboxStatus['status'][]=['NOT_STARTED','SENT','REJECTED','EXPIRED','LOCKED','VERIFIED','RATE_LIMITED','ALREADY_USED']

export function mailbox(view:MailboxView, call:Client, current:()=>boolean) {
  let pending: {body:LocalMailboxCommand,key:string}|undefined
  let closed=false
  async function request(body?:LocalMailboxCommand,retry=false) {
    if(closed||view.busy||!current())return
    if(body?.action==='CONFIRM' && !/^\d{8}$/.test(body.code??'')) { view.state='INVALID';return }
    if(!retry)pending=body?{body,key:crypto.randomUUID()}:undefined
    view.busy=true
    view.retry=false
    try {
      const response=await call(pending?.body,pending?.key)
      if (closed||!current()) return
      if (!statuses.includes(response?.data?.status)) throw new Error('Missing status')
      view.state=response.data.status
      pending=undefined
    } catch(error) {
      if(closed||!current())return
      const status=error && typeof error==='object' && 'status' in error?Number(error.status):0
      view.state=status===401?'SIGNED_OUT':status===403?'FORBIDDEN':status===409?'CONFLICT':
        status===429?'RATE_LIMITED':status===400?'INVALID':'OFFLINE'
      view.retry=view.state==='OFFLINE'
      if(!view.retry)pending=undefined
    } finally {
      if (!closed&&current()) view.busy=false
    }
  }
  return {read:()=>request(), send:()=>request({action:'SEND'}), verify:(code:string)=>request({action:'CONFIRM',code}),
    retry:()=>request(undefined,true), close(){closed=true;pending=undefined}}
}
