// Matches LearningPeriodReport.LEARNING_DAY (Asia/Shanghai), independent of device locale.
const day = 86_400_000
export function untilLearningMidnight(now: number): number {
  return day - ((now + 8 * 3_600_000) % day)
}

/** Schedule a fresh owner read after midnight or tab resumption. No client-side credit changes. */
export function watchLearningDay(refresh: () => Promise<void>): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  let resume: ReturnType<typeof setTimeout> | undefined
  let reading = false
  let again = false
  const doc = typeof document === 'undefined' ? undefined : document
  const win = typeof window === 'undefined' ? undefined : window
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      schedule()
      void read()
    }, untilLearningMidnight(Date.now()) + 250)
  }
  async function read() {
    if (stopped || doc?.visibilityState === 'hidden') return
    if (reading) { again = true; return }
    reading = true
    try { await refresh() }
    finally {
      reading = false
      if (again) { again = false; void read() }
    }
  }
  function wake() {
    clearTimeout(resume)
    if (doc?.visibilityState === 'hidden') return
    schedule()
    resume = setTimeout(() => void read(), 120)
  }
  function restore(event: PageTransitionEvent) { if (event.persisted) wake() }
  schedule()
  doc?.addEventListener('visibilitychange', wake)
  win?.addEventListener('pageshow', restore)
  win?.addEventListener('focus', wake)
  win?.addEventListener('online', wake)
  return () => {
    stopped = true
    clearTimeout(timer)
    clearTimeout(resume)
    doc?.removeEventListener('visibilitychange', wake)
    win?.removeEventListener('pageshow', restore)
    win?.removeEventListener('focus', wake)
    win?.removeEventListener('online', wake)
  }
}
