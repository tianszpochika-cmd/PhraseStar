/**
 * A refresh rotates the refresh token, and presenting the old one again ends the session. When a page is
 * reloaded, or the network drops, between the rotation and its reply, the browser still holds the old one.
 * IAM returns the same rotation for the same Idempotency-Key, so the key is kept until a reply arrives.
 * The key is not a credential: it is useless without the refresh token it was sent with.
 * A native app has no localStorage, so it passes its own key store.
 */
const STORAGE_KEY = 'yx.session.refresh-attempt'
const CONFLICT_RETRY_MS = 400
type AttemptStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
let pending: string | null = null

function browserStorage(): AttemptStore | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

function readAttempt(storage: AttemptStore | null): string | null {
  try { return storage?.getItem(STORAGE_KEY) || pending } catch { return pending }
}

function keepAttempt(storage: AttemptStore | null, key: string): void {
  pending = key
  try { storage?.setItem(STORAGE_KEY, key) } catch { /* memory still covers this page */ }
}

function settleAttempt(storage: AttemptStore | null, key: string): void {
  if (pending === key) pending = null
  try { if (storage?.getItem(STORAGE_KEY) === key) storage?.removeItem(STORAGE_KEY) } catch { /* nothing was stored */ }
}

export interface SessionRefreshOptions {
  newKey(): string
  /** HTTP status of a failed request, or 0 when no reply arrived. */
  statusOf(error: unknown): number
  /** Where to keep the key between app launches. Defaults to localStorage. */
  store?: AttemptStore
}

export async function refreshWithReplay<T>(send: (idempotencyKey: string) => Promise<T>, options: SessionRefreshOptions): Promise<T> {
  // The old cookie is single-use. Two tabs can read an empty attempt store
  // before either writes its key. Serialize *before* reading that store, until
  // the browser has applied the reply. The lock carries no identity or secret.
  // Never retry the callback outside the lock after a rejection.
  if (!options.store && typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('yx.iam.cookie-rotation', { mode: 'exclusive' }, () => rotate(send, options))
  }
  return rotate(send, options)
}

async function rotate<T>(send: (idempotencyKey: string) => Promise<T>, options: SessionRefreshOptions): Promise<T> {
  const storage = options.store ?? browserStorage()
  const attempt = async (key: string): Promise<T> => {
    keepAttempt(storage, key)
    try {
      const reply = await send(key)
      settleAttempt(storage, key)
      return reply
    } catch (error) {
      if (options.statusOf(error) !== 0) settleAttempt(storage, key)
      throw error
    }
  }
  const earlier = readAttempt(storage)
  if (!earlier) return attempt(options.newKey())
  const conflicted = (error: unknown): void => { if (options.statusOf(error) !== 409) throw error }
  try { return await attempt(earlier) } catch (error) { conflicted(error) }
  // 409 means the first request is still running, or its reply already replaced the cookie.
  await new Promise((resolve) => setTimeout(resolve, CONFLICT_RETRY_MS))
  try { return await attempt(earlier) } catch (error) { conflicted(error) }
  return attempt(options.newKey())
}
