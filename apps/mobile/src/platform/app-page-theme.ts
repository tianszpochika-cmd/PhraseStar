/**
 * H5 pages share one document, so App.vue can set the theme on its root once.
 * In the App every page is a separate web view and App.vue is never drawn. Each page root has to be told.
 */
interface PageView { evalJS?: (script: string) => void }
interface NativePage { $getAppWebview?: () => PageView | null | undefined }

let script = ''

export function pageThemeScript(theme: string, variables: Record<string, string>): string {
  const values = JSON.stringify([theme, Object.entries(variables)]).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return `(function(v){var r=document.documentElement;r.dataset.theme=v[0];v[1].forEach(function(p){r.style.setProperty(p[0],p[1])})})(${values})`
}

function paint(page: NativePage | undefined): void {
  if (!script) return
  try { page?.$getAppWebview?.()?.evalJS?.(script) } catch { /* The page closed first. The next page is painted when it opens. */ }
}

/** Remember the theme and repaint every page that is still open. */
export function applyAppPageTheme(theme: string, variables: Record<string, string>): void {
  script = pageThemeScript(theme, variables)
  for (const page of getCurrentPages() as unknown as NativePage[]) paint(page)
}

function paintCurrentPage(): void {
  const pages = getCurrentPages() as unknown as NativePage[]
  paint(pages[pages.length - 1])
}

/** Page hooks only run on pages, so the mixin does not touch components. */
export const appPageThemeMixin = { onLoad: paintCurrentPage, onShow: paintCurrentPage, onReady: paintCurrentPage }
