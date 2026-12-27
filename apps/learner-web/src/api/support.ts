import type { SupportConversation, SupportTextTicketRequest } from '@englishflow/contracts'
import { createClientId } from '../platform/client-id'
import { apiClient } from './client'
import { ticketReplyCount } from '../../../../packages/domain/src/local-ticket-replies'
import type { ClosureBoard } from '../domain/it7-closure'

export type SupportTicketState =
  | 'OPEN'
  | 'ACKNOWLEDGED'
  | 'IN_PROGRESS'
  | 'WAITING_CUSTOMER'
  | 'RESOLVED'
  | 'CLOSED'

export interface SupportTicket {
  unreadReplies?: number
  ticketId: string
  categoryCode: string
  state: SupportTicketState
  priority: string
  slaState: string | null
  slaDueAt: string | null
  redactionVersion: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function unwrap(value: unknown): unknown {
  if (!isRecord(value)) return value
  return 'data' in value ? value.data : value
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value : fallback
}

function ticketOf(value: unknown): SupportTicket | null {
  const source = unwrap(value)
  if (!isRecord(source)) return null
  const ticketId = text(source.ticketId)
  if (!ticketId) return null
  return {
    ticketId,
    ...ticketReplyCount(source),
    categoryCode: text(source.categoryCode, 'TECHNICAL'),
    state: (text(source.state, 'OPEN') as SupportTicket['state']),
    priority: text(source.priority, 'NORMAL'),
    slaState: typeof source.slaState === 'string' ? source.slaState : null,
    slaDueAt: typeof source.slaDueAt === 'string' ? source.slaDueAt : null,
    redactionVersion: typeof source.redactionVersion === 'string' ? source.redactionVersion : null,
  }
}

export async function readClosureBoard(): Promise<ClosureBoard | null> {
  const raw = await apiClient.get<unknown>('/support/tickets?projection=it7')
  const data = unwrap(raw)
  return isRecord(data) ? data as ClosureBoard : null
}

export async function listSupportTickets(cursor: string | null = null) {
  const query = new URLSearchParams({ pageSize: '20' })
  if (cursor) query.set('cursor', cursor)
  const raw = await apiClient.get<unknown>('/support/tickets?' + query)
  const meta = isRecord(raw) && isRecord(raw.meta) ? raw.meta : {}
  const next = meta.hasMore === true ? text(meta.nextCursor) : null
  if (next !== null && (!next || next === cursor)) throw new Error('SUPPORT_CURSOR_INVALID')
  const data = unwrap(raw)
  const items = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.items) ? data.items : []
  const tickets = items.flatMap((item) => {
    const ticket = ticketOf(item)
    return ticket ? [ticket] : []
  })
  return { tickets, next }
}

export async function getSupportTicket(ticketId: string): Promise<SupportTicket | null> {
  return ticketOf(await apiClient.get<unknown>(`/support/tickets/${encodeURIComponent(ticketId)}`))
}

const conversation = (response: unknown): SupportConversation => (response as { data: SupportConversation }).data
const conversationPath = (ticketId: string) => `/support/tickets/${encodeURIComponent(ticketId)}/conversation`

/** The caller keeps the key until the text is accepted, so a retry cannot create a second ticket. */
export const supportKey = () => createClientId('support')

export async function createTextTicket(request: SupportTextTicketRequest, key: string): Promise<SupportConversation> {
  return conversation(await apiClient.post('/support/text-tickets', request, { headers: { 'Idempotency-Key': key } }))
}

export async function readSupportConversation(ticketId: string): Promise<SupportConversation> {
  return conversation(await apiClient.get(conversationPath(ticketId)))
}

export async function sendSupportMessage(ticketId: string, message: string, key: string): Promise<SupportConversation> {
  return conversation(await apiClient.post(conversationPath(ticketId), { message }, { headers: { 'Idempotency-Key': key } }))
}
