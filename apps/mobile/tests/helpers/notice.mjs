import { createRequire } from 'node:module'

const { watch } = createRequire(import.meta.url)('vue')

/** A stand-in for src/platform/notice.ts that keeps what a page said, as [text, tone]. */
export function noticeStub() {
  const said = []
  const notify = (text, tone = 'info') => { if (text) said.push([text, tone]) }
  return { said, notify, clearNotice() {}, useNotice: (message, tone = 'bad') => watch(message, (text) => { if (text) notify(text, tone) }, { flush: 'sync' }) }
}
