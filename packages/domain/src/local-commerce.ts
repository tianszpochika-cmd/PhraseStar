import type { LocalMembershipCommand, LocalMembershipState, LocalCommerceCommand, LocalCommerceReceipt,
  LocalCommerceWorkspace } from '../../contracts/generated/openapi'

type Actor = 'member' | 'staff'
type Result<A extends Actor> = A extends 'member' ? LocalMembershipState : LocalCommerceWorkspace
type Command<A extends Actor> = A extends 'member' ? LocalMembershipCommand : LocalCommerceCommand
type Row = Record<string, unknown>
type Failure = 'denied'|'conflict'|'unavailable'|'invalid'|'failed'
const record = (value:unknown):value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
export const validTrialCode = (input:string) => /^EF-[A-F0-9]{36}$/.test(input.trim())
const date = (raw:unknown) => typeof raw === 'string' && Number.isFinite(Date.parse(raw))
const price = (row:Row) => row.currency === 'CNY' && row.amountMinor === 990
const ref = (v:unknown) => typeof v === 'string' && /^[a-f0-9]{12}$/.test(v)
const order = (v:unknown) => typeof v === 'string' && /^ord_[a-f0-9-]{36}$/.test(v)
const sku = (v:unknown) => record(v) && v.skuId === 'LAB-VIP-30D' && v.days === 30 && price(v)
const statuses = ['CREATED','CANCELLED','PAID','REFUNDED']

export function readTrial<A extends Actor>(actor:A,raw:unknown):Result<A> {
  const v = record(raw) ? raw.data : null
  if (!record(v) || v.scope !== 'LOCAL_SANDBOX_ONLY' || (v.sku !== undefined && !sku(v.sku))
      || !Array.isArray(v.orders) || v.orders.length > 100
      || !v.orders.every(row => record(row) && order(row.orderId) && price(row)
        && statuses.includes(String(row.status)) && date(row.createdAt))) throw new Error('Invalid sandbox read')
  if (actor === 'staff') {
    if (!Array.isArray(v.codes) || v.codes.length > 100 || !v.codes.every(c => record(c) && ref(c.codeRef)
        && !Object.hasOwn(c,'activationCode') && date(c.expiresAt)
        && ['AVAILABLE','REDEEMED','REVOKED','EXPIRED'].includes(String(c.status)))) {
      throw new Error('Invalid code inventory')
    }
  } else if (typeof v.vipActive !== 'boolean' || !Array.isArray(v.entitlements)
      || v.entitlements.length > 100 || (v.vipActive ? v.sampleLesson !== 'LOCAL_MEETING' : v.sampleLesson !== undefined)
      || !v.entitlements.every(g => record(g) && typeof g.entitlementId === 'string'
        && ['ACTIVE','REVOKED','EXPIRED'].includes(String(g.status)) && date(g.expiresAt)
        && (g.sourceType === 'ORDER' || g.sourceType === 'ACTIVATION_CODE'))) {
    throw new Error('Invalid entitlement receipt')
  }
  return v as Result<A>
}

export interface Shop<A extends Actor> {
  data?: Result<A>
  receipt?: LocalCommerceReceipt
  error?: Failure
  busy:boolean
  pending:boolean
}

export function localShop<A extends Actor>(actor:A,model:Shop<A>,
  request:(route:string,body?:Command<A>,key?:string) => Promise<unknown>) {
  const path = actor === 'staff' ? '/admin/commerce/local-sandbox' : '/commerce/local-sandbox'
  let closed = false
  let pending: {body:Command<A>; key:string} | undefined
  async function refresh() {
    if (closed || model.busy) return
    model.busy = true
    model.error = undefined
    try {
      if (pending) {
        const {body,key} = pending
        const response = await request(path,body,key)
        if (closed) return
        const receipt = record(response) ? response.data : null
        if (!record(receipt) || receipt.action !== body.action || typeof receipt.replayed !== 'boolean'
            || typeof receipt.status !== 'string' || typeof receipt.ref !== 'string'
            || (receipt.activationCode !== undefined && (actor !== 'staff' || receipt.action !== 'ISSUE'
              || receipt.replayed || typeof receipt.activationCode !== 'string' || !validTrialCode(receipt.activationCode)))) {
          throw new Error('Invalid sandbox receipt')
        }
        model.receipt = receipt as LocalCommerceReceipt
        model.pending = false
        pending = undefined
      }
      const result = await request(path)
      if (!closed) model.data = readTrial(actor,result)
    } catch (error) {
      if (closed) return
      const status = record(error) ? error.status : undefined
      model.error = status === 401 || status === 403 ? 'denied'
        : status === 404 || status === 409 ? 'conflict'
          : status === 400 || status === 422 ? 'invalid' : status === 503 ? 'unavailable' : 'failed'
      if (model.error !== 'unavailable' && model.error !== 'failed') {
        pending = undefined
        model.pending = false
      }
      if (model.error === 'denied') model.data = model.receipt = undefined
    } finally { if (!closed) model.busy = false }
  }
  async function submit(body:Command<A>) {
    if (closed || !model.data || model.busy || model.error || pending) return
    model.receipt = undefined
    pending = {body,key:crypto.randomUUID()}
    model.pending = true
    await refresh()
  }
  function clear() {
    closed = true
    model.data = model.receipt = undefined
    pending = undefined
  }
  return {refresh,submit,clear}
}
