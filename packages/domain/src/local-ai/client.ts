import type { AccountReview, Audit, BenchmarkReview, Courses, History, Knowledge, Receipt, Record as LabRecord, Turn } from '../../../contracts/phase2-local/types'

export type { AccountReview, Audit, BenchmarkReview, Courses, History, Knowledge, LabRecord, Turn }
export type LabInput = Turn | AccountReview | BenchmarkReview
type Auth = { accessToken: string | null; subject: string | null; generation: number; authenticated: boolean }
type Progress = { fragments: number; preview: string }
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

export class LabError extends Error {
  constructor(readonly status: number) { super('Local experiment unavailable') }
}

// Only the server's postchecked delta channel contains displayable text. Never render raw JSON.
function preview(json: string) {
  const part = /"(?:message|reply|corrected|rewrite|translation|reason|title)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(json)
  if (!part) return ''
  try { return JSON.parse('"' + part[1] + '"') as string } catch { return '' }
}

export async function readEvents(stream: ReadableStream<Uint8Array>, receipt: Receipt, report: (p: Progress) => void) {
  const reader = stream.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = '', collected = '', fragments = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) throw new LabError(502)
      buffer += decoder.decode(value, { stream: true })
      if (buffer.length > 262144) throw new LabError(502)
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const [name, data] = buffer.slice(0, index).split('\n')
        buffer = buffer.slice(index + 2)
        if (!name?.startsWith('event: ') || !data?.startsWith('data: ')) throw new LabError(502)
        const item = JSON.parse(data.slice(6))
        switch (name.slice(7)) {
          case 'state':
            if (item?.request_id !== receipt.request_id) throw new LabError(502)
            break
          case 'progress':
            if (!Number.isInteger(item?.fragments) || item.fragments < fragments || item.fragments > 4096) throw new LabError(502)
            fragments = item.fragments
            report({ fragments, preview: '' })
            break
          case 'delta':
            if (typeof item?.chunk !== 'string' || collected.length > 65536) throw new LabError(502)
            collected += item.chunk
            report({ fragments, preview: preview(collected) })
            break
          case 'final':
            if (item?.request_id !== receipt.request_id || !item.synthetic
              || !['fixture-v1', 'qwen4-35b-a3b-local'].includes(item.provider)
              || !['DELIVERED', 'DEGRADED', 'CANCELLED', 'WITHDRAWN'].includes(item.state)
              || (item.state === 'DELIVERED' && (!item.result || JSON.stringify(JSON.parse(collected)) !== JSON.stringify(item.result))))
              throw new LabError(502)
            return item as LabRecord
          default: throw new LabError(502)
        }
      }
    }
  } finally { await reader.cancel().catch(() => undefined) }
}

export function localAiClient(snapshot: () => Auth) {
  const { subject, generation } = snapshot()
  const lifetime = new AbortController()
  type Active = { controller: AbortController; id?: string }
  let active: Active | undefined

  function owner() {
    const current = snapshot()
    if (lifetime.signal.aborted || !current.authenticated || !current.accessToken || !subject
        || current.subject !== subject || current.generation !== generation) throw new LabError(401)
    return current.accessToken
  }

  async function request(path: string, method = 'GET', body?: LabInput, signal?: AbortSignal, nonce?: string) {
    const response = await fetch('/__local_ai' + path, {
      method, credentials: 'omit', cache: 'no-store', redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + owner(),
        ...(method === 'GET' ? {} : { 'Idempotency-Key': nonce ?? crypto.randomUUID() }),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.any([lifetime.signal, ...(signal ? [signal] : []), AbortSignal.timeout(path.endsWith('/events') ? 200000 : 15000)]),
    })
    owner()
    if (!response.ok) throw new LabError(response.status)
    return response
  }

  async function read<T>(path: string) {
    const data = await (await request(path)).json()
    owner()
    if (!Array.isArray(data)) throw new LabError(502)
    return data as T
  }

  async function send(body: LabInput, report: (p: Progress) => void) {
    if (active) throw new LabError(409)
    const run: Active = { controller: new AbortController() }
    active = run
    const nonce = crypto.randomUUID()
    try {
      let accepted: Response
      try { accepted = await request('/turns', 'POST', body, undefined, nonce) }
      catch (e) {
        if (run.controller.signal.aborted || e instanceof LabError) throw e
        accepted = await request('/turns', 'POST', body, undefined, nonce)
      }
      const receipt: Receipt = await accepted.json()
      if (accepted.status !== 202 || !uuid.test(receipt.request_id)) throw new LabError(502)
      run.id = receipt.request_id
      const path = '/turns/' + run.id
      if (run.controller.signal.aborted) {
        await request(path, 'DELETE')
        throw new LabError(499)
      }
      const stream = await request(path + '/events', 'GET', undefined, run.controller.signal)
      if (!stream.body || !stream.headers.get('Content-Type')?.startsWith('text/event-stream')) throw new LabError(502)
      const result = await readEvents(stream.body, receipt, event => { owner(); report(event) })
      owner()
      if (result.task !== body.task) throw new LabError(502)
      if ('confirmation' in body && result.state === 'DELIVERED') {
        const proof = result.review_evidence
        if (!proof?.confirmed || proof.source !== body.confirmation.source || proof.minutes !== body.minutes
          || proof.snapshot.length !== body.snapshot.length || result.benchmark_input_digest
          || proof.snapshot.some((entry, i) => {
            const prior = body.snapshot[i]
            return !prior || ['point', 'misses', 'pending', 'due', 'due_count'].some(key =>
              entry[key as keyof typeof entry] !== prior[key as keyof typeof prior])
          })) throw new LabError(502)
      }
      if ('benchmark' in body && (!result.benchmark_input_digest || result.review_evidence)) throw new LabError(502)
      return result
    } finally { active = undefined }
  }

  function cancel() {
    if (!active) return
    active.controller.abort()
    if (active.id) void request('/turns/' + active.id, 'DELETE').catch(() => undefined)
  }

  async function replay(id: string): Promise<LabRecord> {
    if (!uuid.test(id)) throw new LabError(422)
    const data = await (await request('/turns/' + id)).json()
    owner()
    if (data?.request_id !== id || data.state !== 'DELIVERED' || data.synthetic !== true
      || !data.result || !['tutor', 'roleplay'].includes(data.task)) throw new LabError(502)
    return data
  }

  async function forget(id: string) {
    if (!uuid.test(id)) throw new LabError(422)
    const response = await request('/history/' + id, 'DELETE')
    if (response.status !== 204) throw new LabError(502)
  }

  return {
    async editorDraft(id: string): Promise<LabRecord> {
      if (!uuid.test(id)) throw new LabError(422)
      const value = await (await request('/turns/' + id)).json()
      owner()
      if (value?.request_id !== id || value.state !== 'DELIVERED' || value.synthetic !== true
        || value.task !== 'content' || value.result?.source !== 'LOCAL_QWEN' || value.result.status !== 'draft')
        throw new LabError(409)
      return value
    },
    async reviewSource(readProgress: () => Promise<unknown>) {
      const response = await request('/audit')
      await response.body?.cancel()
      owner()
      const data = await readProgress()
      owner()
      return data
    },
    replay, forget, courses: () => read<Courses>('/courses'),
    send, cancel, dispose() { cancel(); lifetime.abort() },
    history: () => read<History>('/history'),
    knowledge: () => read<Knowledge>('/knowledge'),
    audit: () => read<Audit>('/audit'),
    clear: () => request('/history', 'DELETE'),
    revoke: () => request('/consent', 'DELETE'),
    async withdraw(id: string) {
      if (!uuid.test(id)) throw new LabError(422)
      const data = await (await request('/turns/' + id + '/suggestion', 'DELETE')).json()
      owner()
      if (data?.request_id !== id || data.state !== 'WITHDRAWN' || data.result !== null || data.review_evidence)
        throw new LabError(502)
    },
  }
}
