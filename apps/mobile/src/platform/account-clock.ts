export { browserAccountClock, type TimerView } from '../../../../packages/domain/src/local-practice/browser-account-clock'

export const localTimerEnabled = import.meta.env.DEV && import.meta.env.VITE_LOCAL_STUDY_TIME === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
