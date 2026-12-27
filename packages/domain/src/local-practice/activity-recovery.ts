import type { PracticeActivitySignal, PracticeActivityReceipt } from '../../../contracts/generated/openapi'

export type Post = (signal: PracticeActivitySignal, key: string, recover?: boolean) => Promise<PracticeActivityReceipt>
export type BoundaryStore = {
  save: (pending: readonly PracticeActivitySignal[]) => void
  reconcile: (send: Post, owner: () => boolean) => Promise<void>
}

const prefix = 'yx:dev:practice-boundary:v1:'
const maxAge = 24 * 60 * 60 * 1000
const kinds = ['INTERACTION','HEARTBEAT','BLUR','PAUSE','OFFLINE','STOP']
type Boundary = { scope: string, expires: number, first: number, kinds: PracticeActivitySignal['kind'][] }

export function validReceipt(result: PracticeActivityReceipt, seq: number) {
  return result.policy === 'P1_SESSION_V1' && result.sequence === seq &&
    Number.isInteger(result.creditedSeconds) && result.creditedSeconds >= 0 && result.creditedSeconds <= 15
}

// Opt-in browser lab only. Store no subject, practice reference, answer, credential
// or duration. The digest selects pending signals only after a new authenticated
// open returns the same opaque assignment. Storage failure leaves in-tab retry intact.
export function activityRecovery(ref: string, stream: string, storage: Storage, now = Date.now): BoundaryStore {
  const ownKey = prefix + stream
  const digest = crypto.subtle.digest('SHA-256', new TextEncoder().encode('yx-practice-v1/' + ref))
    .then(bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join(''))
    .catch(() => '')
  let revision = 0
  function save(pending: readonly PracticeActivitySignal[]) {
    const rev = ++revision
    const first = pending[0]?.sequence
    const steps = pending.map(s => s.kind)
    void digest.then(scope => {
      if (!scope || revision !== rev) return
      if (first === undefined) storage.removeItem(ownKey)
      else if (steps.length <= 8) storage.setItem(ownKey, JSON.stringify({scope,expires:now()+maxAge,first,kinds:steps}))
    }).catch(() => undefined)
  }
  function scan(scope: string) {
    const rows: {key:string,raw:string,row:Boundary}[] = []
    for (let i=storage.length-1;i>=0;i--) {
      const key = storage.key(i)
      if (!key?.startsWith(prefix) || !/^[0-9a-f]{32}$/.test(key.slice(prefix.length))) continue
      const raw = storage.getItem(key)
      if (!raw) continue
      let row: Boundary
      try { row = JSON.parse(raw) } catch { storage.removeItem(key); continue }
      if (!row || !Number.isSafeInteger(row.expires) || row.expires <= now() || row.expires > now()+maxAge ||
          !Number.isInteger(row.first) || row.first < 1 || !Array.isArray(row.kinds) ||
          !row.kinds.length || row.kinds.length > 8 || row.first + row.kinds.length - 1 > 100000 ||
          !row.kinds.every(value => kinds.includes(value))) {
        storage.removeItem(key)
        continue
      }
      if (key !== ownKey && row.scope === scope) rows.push({key,raw,row})
    }
    return rows.slice(0,8)
  }
  async function reconcile(send: Post, owner: () => boolean) {
    const scope = await digest
    if (!owner() || !scope) return
    let rows: ReturnType<typeof scan>
    try { rows=scan(scope) } catch { return }
    for (const {key,raw,row} of rows) {
      const prior = key.slice(prefix.length)
      for (const [offset,kind] of row.kinds.entries()) {
        if (!owner()) return
        const sequence = row.first+offset
        const receipt = await send({practiceRef:ref,stream:prior,sequence,kind}, 'study-'+prior+'-'+sequence, true)
        if (!validReceipt(receipt,sequence)) throw new Error('Invalid study receipt')
      }
      if (!owner()) return
      // Another open tab could have appended a boundary meanwhile.
      try { if (storage.getItem(key) === raw) storage.removeItem(key) } catch { return }
    }
  }
  return {save,reconcile}
}
