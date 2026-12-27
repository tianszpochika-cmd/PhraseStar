import type { LocalTicketFiles, LocalTicketCommand } from '../../contracts/generated/openapi'
type Raw = Record<string,unknown>
const object = (value:unknown):value is Raw => !!value && typeof value === 'object' && !Array.isArray(value)
const id = (value:unknown):value is string => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
const unsafe = /[<>@]|:\/\/|javascript:|data:|www\.|bearer\s|password|private.key|access.token|cookie:|[0-9]{7}|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]|\p{Cf}/iu
const allowed = (value:unknown):value is string => typeof value === 'string' && value.length <= 1024
  && !!value.trim() && !unsafe.test(value) && new TextEncoder().encode(value).length <= 1024
type ErrorCode = 'denied'|'conflict'|'unavailable'|'invalid'|'missing'
type Transport = (path:string,body?:LocalTicketCommand,key?:string) => Promise<unknown>
export interface LocalFilesPanel {
  visible:boolean
  busy:boolean
  preview:string
  error?:ErrorCode
  data?:LocalTicketFiles
  pending:boolean
}
export const filesPanel = ():LocalFilesPanel => ({visible:false,busy:false,preview:'',pending:false})

export async function readSample(file:Pick<File,'name'|'type'|'size'|'arrayBuffer'>) {
  if (!/^[^/\\]+\.txt$/i.test(file.name) || !['text/plain',''].includes(file.type) || file.size < 1 || file.size > 1024) {
    throw new Error('Invalid text sample')
  }
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength !== file.size) throw new Error('Size mismatch')
  const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  if (!allowed(text)) throw new Error('Unsupported text')
  return text
}

export function ticketSnapshot(raw:unknown):LocalTicketFiles {
  const data = object(raw) ? raw.data : undefined
  if (!object(data) || !Array.isArray(data.files) || data.files.length > 2
      || typeof data.canAttach !== 'boolean' || typeof data.unreadReplies !== 'number'
      || !Number.isInteger(data.unreadReplies) || data.unreadReplies < 0 || data.unreadReplies > 200
      || (data.unreadReplies > 0 ? !id(data.latestReplyId) : data.latestReplyId !== undefined)) throw new Error('Invalid reply receipt')
  for (const item of data.files) {
    if (!object(item) || !id(item.attachmentId) || item.mime !== 'text/plain'
      || typeof item.sizeBytes !== 'number' || !Number.isInteger(item.sizeBytes) || item.sizeBytes < 1 || item.sizeBytes > 1024
      || !['READY','PENDING','REVOKING','UNAVAILABLE'].includes(String(item.status))
      || (item.status === 'READY' ? !allowed(item.text) || new TextEncoder().encode(item.text).length !== item.sizeBytes
        : item.text !== undefined)) throw new Error('Invalid private preview')
  }
  return data as LocalTicketFiles
}

export function localFiles(panel:LocalFilesPanel,ticket:string,staff:boolean,transport:Transport) {
  if (!id(ticket)) throw new Error('Invalid ticket')
  const path = (staff ? '/admin/ops/tickets/' : '/support/tickets/') + ticket + '/local-files'
  let closed = false
  let generation = 0
  let selecting = false
  let pending: {command:LocalTicketCommand; key:string} | undefined
  async function load() {
    if (panel.busy || closed) return
    selecting = false
    panel.visible = panel.busy = true
    panel.error = undefined
    const run = ++generation
    try {
      if (pending) {
        const {command,key} = pending
        const response = await transport(path,command,key)
        if (run !== generation) return
        const receipt = object(response) ? response.data : undefined
        if (!object(receipt) || receipt.action !== command.action || !id(receipt.ref)
            || receipt.status !== ({ADD:'READY',REVOKE:'REVOKED',ACK:'READ'} as const)[command.action]) {
          throw new Error('Invalid attachment receipt')
        }
        if (command.action === 'ADD') panel.preview = ''
        pending = undefined
        panel.pending = false
      }
      const result = await transport(path)
      if (run !== generation) return
      panel.data = ticketSnapshot(result)
    } catch (error) {
      if (run !== generation) return
      panel.data = undefined
      const code = object(error) ? error.status : null
      panel.error = code === 401 || code === 403 ? 'denied' : code === 409 ? 'conflict'
        : code === 404 || code === 410 ? 'missing' : code === 400 || code === 422 ? 'invalid' : 'unavailable'
      if (panel.error !== 'unavailable') {
        pending = undefined
        panel.pending = false
      }
      if (panel.error === 'denied' || panel.error === 'missing') panel.preview = ''
    } finally { if (run === generation) panel.busy = false }
  }

  function send(command:LocalTicketCommand) {
    if (staff || closed || pending || panel.busy || !panel.data) return
    if (command.action === 'ADD' && (!panel.data.canAttach || !allowed(command.text))) return
    if (command.action === 'ACK' && !id(command.replyId)) return
    if (command.action === 'REVOKE' && !id(command.attachmentId)) return
    pending = {command,key:crypto.randomUUID()}
    panel.pending = true
    if (command.action === 'REVOKE') panel.data = undefined
    return load()
  }
  function pick() {
    if (closed || staff || !panel.data?.canAttach || panel.busy || pending) return
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'text/plain,.txt'
    const run = ++generation
    selecting = true
    panel.preview = ''
    panel.error = undefined
    input.oncancel = () => { if (run === generation) selecting = false }
    input.onchange = async () => {
      if (run !== generation) return
      selecting = false
      const file = input.files?.[0]
      if (!file) return
      panel.busy = true
      try {
        const value = await readSample(file)
        if (run === generation) panel.preview = value
      } catch { if (run === generation) panel.error = 'invalid' }
      finally { if (run === generation) panel.busy = false }
    }
    input.click()
  }
  function reset() {
    ++generation
    selecting = false
    pending = undefined
    panel.data = undefined
    panel.error = undefined
    Object.assign(panel,filesPanel())
  }
  function dispose() { closed=true; reset() }
  function check() {
    if (!closed && !selecting && panel.visible && !panel.pending && !panel.busy && !panel.preview && !panel.error && !document.hidden) {
      void load()
    }
  }
  return {load,send,pick,reset,dispose,check}
}
