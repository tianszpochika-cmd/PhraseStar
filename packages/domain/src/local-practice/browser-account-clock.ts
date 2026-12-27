import { accountClock, type TimerView } from './account-clock'
import { activityRecovery, type BoundaryStore, type Post } from './activity-recovery'
export type { TimerView } from './account-clock'

export function browserAccountClock(view: TimerView, ref: string, post: Post, owner: () => boolean) {
  const stream = crypto.randomUUID().replaceAll('-','')
  let journal: BoundaryStore | undefined
  try { journal = activityRecovery(ref, stream, window.localStorage) } catch { /* private or blocked storage */ }
  const clock = accountClock(view, ref, stream, post, owner, Date.now, journal)
  const foreground = () => !document.hidden && document.hasFocus()
  const blur = () => { void clock.pause('BLUR') }
  const visibility = () => { if (!foreground()) blur() }
  const activity = () => { if (foreground()) void clock.interact() }
  const offline = () => clock.offline()
  const online = () => {
    if (view.status === 'offline' || view.status === 'unconfirmed') void clock.reconnect()
  }
  window.addEventListener('blur', blur)
  window.addEventListener('pagehide', blur)
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('offline', offline)
  window.addEventListener('online', online)
  const timer = setInterval(() => { void clock.tick(foreground()) }, 10000)
  function toggle() {
    if (view.status === 'active') void clock.pause()
    else if (!navigator.onLine) view.status = 'offline'
    else if (foreground()) void clock.resume()
  }
  function release() {
    clearInterval(timer)
    window.removeEventListener('blur', blur)
    window.removeEventListener('pagehide', blur)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('offline', offline)
    window.removeEventListener('online', online)
  }
  return {
    toggle, activity,
    async finish() {
      release()
      // Timing unavailability must not block the answer or its recovery.
      let deadline: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([clock.stop(), new Promise<void>(resolve => { deadline = setTimeout(resolve,1500) })])
      } finally { clearTimeout(deadline) }
    },
    discard() { release(); clock.discard() },
  }
}
