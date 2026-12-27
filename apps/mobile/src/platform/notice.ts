import { ref, watch } from 'vue'

export type NoticeTone = 'good' | 'bad' | 'info'
export interface Notice { id: number; text: string; tone: NoticeTone }

/** Long enough to read, and errors stay a little longer. */
const SHOWN_MS: Readonly<Record<NoticeTone, number>> = { good: 2600, info: 3200, bad: 4600 }

/** The one message on screen. Every page draws it (components/TopNotice.vue), so it survives moving to another page. */
export const notice = ref<Notice | null>(null)
let count = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function clearNotice(): void {
  clearTimeout(timer)
  notice.value = null
}

/** Says what just happened, at the top of the screen. Page states with their own button and field hints stay in the page. */
export function notify(text: string, tone: NoticeTone = 'info'): void {
  const words = text.trim()
  if (!words) return
  clearTimeout(timer)
  notice.value = { id: ++count, text: words, tone }
  timer = setTimeout(clearNotice, SHOWN_MS[tone])
}

/** Shows a page message whenever it gets a new text. Sync, so a message that is cleared and set again shows again. */
export function useNotice(
  message: () => string | null | undefined | false,
  tone: NoticeTone = 'bad',
  options: { clearOnReset?: boolean } = {},
): void {
  let shownId: number | undefined
  watch(message, (text) => {
    if (text && text.trim()) {
      notify(text, tone)
      shownId = notice.value?.id
    } else if (options.clearOnReset && shownId !== undefined && notice.value?.id === shownId) {
      clearNotice()
    }
  }, { flush: 'sync' })
}
