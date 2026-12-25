/**
 * H5 pages share one document, so App.vue can set the theme on its root once.
 * In the App every page is a separate web view and App.vue is never drawn. Each page root has to be told.
 */
import { MOBILE_TABS } from './tabs'

interface PageView { id?: string; evalJS?: (script: string) => void; show?: (...args: unknown[]) => void }
interface NativePage { route?: string; $getAppWebview?: () => PageView | null | undefined }

let script = ''

export function pageThemeScript(theme: string, variables: Record<string, string>): string {
  const values = JSON.stringify([theme, Object.entries(variables)]).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return `(function(v){var r=document.documentElement;r.dataset.theme=v[0];v[1].forEach(function(p){r.style.setProperty(p[0],p[1])})})(${values})`
}

function paint(page: NativePage | undefined): void {
  if (!script) return
  try { page?.$getAppWebview?.()?.evalJS?.(script) } catch { /* The page closed first. The next page is painted when it opens. */ }
}

/** A new web view lays out once before iOS tells it about the notch, and the page jumps. The App already knows the size. */
function safeArea(): Record<string, string> {
  try {
    const inset = (plus as unknown as { navigator: { getSafeAreaInsets: () => { top?: number; bottom?: number } } }).navigator.getSafeAreaInsets()
    // The portrait values, also when the App starts on its side: CSS takes over there (theme/glass.scss).
    return typeof inset.top === 'number' && inset.top > 0 ? { '--ios-inset-top': `${inset.top}px`, '--ios-bottom': `${inset.bottom ?? 0}px` } : {}
  } catch { return {} }
}

interface WebView { id?: string; setStyle?: (style: Record<string, string>) => void }
interface PageColor { backgroundColor?: string }
declare const __uniConfig: { globalStyle?: PageColor } | undefined
declare const __uniRoutes: Array<{ meta?: PageColor }> | undefined

/**
 * A page shows the color of its web view until its first paint. pages.json only knows the light one, so a dark page
 * would open with a white flash. This hands the current color to pages that open later and to the ones already made,
 * including the empty one the App keeps ready.
 */
function paintWebViews(color: string | undefined): void {
  if (!color || !/^#[\da-f]{6}$/i.test(color)) return
  try {
    const config = typeof __uniConfig === 'undefined' ? undefined : __uniConfig
    const routes = typeof __uniRoutes === 'undefined' ? undefined : __uniRoutes
    if (config?.globalStyle) config.globalStyle.backgroundColor = color
    for (const route of routes ?? []) if (route.meta) route.meta.backgroundColor = color
    const views = (plus as unknown as { webview: { all: () => WebView[] } }).webview.all()
    for (const view of views) {
      if (/^\d+$/.test(String(view.id))) view.setStyle?.({ background: color, backgroundColorTop: color, backgroundColorBottom: color, animationAlphaBGColor: color })
    }
  } catch { /* Colors stay as pages.json has them. */ }
}

/** Remember the theme and repaint every page that is still open. */
export function applyAppPageTheme(theme: string, variables: Record<string, string>): void {
  script = pageThemeScript(theme, { ...variables, ...safeArea() })
  const color = variables['--ios-bg'] ?? ''
  paintWebViews(color.startsWith('var(') ? variables['--yx-surface-page'] : color)
  for (const page of getCurrentPages() as unknown as NativePage[]) paint(page)
}

function paintCurrentPage(): void {
  const pages = getCurrentPages() as unknown as NativePage[]
  paint(pages[pages.length - 1])
}

function currentView(): PageView | null | undefined {
  const pages = getCurrentPages() as unknown as NativePage[]
  try { return pages[pages.length - 1]?.$getAppWebview?.() } catch { return undefined }
}

/** Longest wait for a page to draw itself. After this it opens as it is. */
const FIRST_DRAW_LIMIT = 420
/** iOS only starts to paint a web view once it is on screen. A few frames are enough. */
const PAINT_TIME = 90

type Show = (this: PageView, ...args: unknown[]) => void
interface Held { ready: boolean; before?: PageView; asked?: () => void; timer: ReturnType<typeof setTimeout> }
const held = new Map<string, Held>()
const hooked = new WeakSet<object>()

/** uni keeps its own object for a web view, so the hook goes on the class that both objects share. */
function hookShow(view: PageView): boolean {
  const kind = Object.getPrototypeOf(view) as { show?: Show } | null
  if (!kind || typeof kind.show !== 'function' || !Object.prototype.hasOwnProperty.call(kind, 'show')) return false
  if (hooked.has(kind)) return true
  const show = kind.show
  kind.show = function (this: PageView, ...args: unknown[]) {
    const wait = held.get(String(this.id))
    if (!wait) { show.apply(this, args); return }
    wait.asked = () => {
      held.delete(String(this.id))
      const { before } = wait
      if (!before) { show.apply(this, args); return }
      show.call(this, 'none')
      show.call(before, 'none')
      // Another tab may have been opened in the meantime. Then this one stays below.
      setTimeout(() => { if (String(front?.id) === String(this.id)) show.apply(this, args) }, PAINT_TIME)
    }
    if (wait.ready) wait.asked()
  }
  hooked.add(kind)
  return true
}

/**
 * uni shows a new page after a fixed delay, drawn or not, and an empty page looks like a flash.
 * A pushed page waits for its content before it slides in. A tab does not slide: it opens under the tab `before` it,
 * paints there, and then comes to the front.
 */
export function holdUntilDrawn(view: PageView | null | undefined, before?: PageView | null, limit = FIRST_DRAW_LIMIT): void {
  if (!view?.id || !hookShow(view)) return
  const id = String(view.id)
  held.set(id, { ready: false, before: before ?? undefined, timer: setTimeout(() => releaseDrawn(id), limit) })
}

/** The page has drawn itself, or has had long enough to. */
export function releaseDrawn(id: string): void {
  const wait = held.get(id)
  if (!wait || wait.ready) return
  clearTimeout(wait.timer)
  wait.ready = true
  wait.asked?.()
}

let opened = false
/** The tab on screen, or nothing while a pushed page covers it. */
let front: PageView | null | undefined
function loaded(): void {
  paintCurrentPage()
  // The first page is already on screen.
  if (opened) holdUntilDrawn(currentView(), currentIsTab() ? front : undefined)
  opened = true
}

function currentIsTab(): boolean {
  const pages = getCurrentPages() as unknown as NativePage[]
  return MOBILE_TABS.some((tab) => tab.path === `/${pages[pages.length - 1]?.route}`)
}

function shown(): void {
  paintCurrentPage()
  front = currentIsTab() ? currentView() : undefined
}

function drawn(): void {
  paintCurrentPage()
  releaseDrawn(String(currentView()?.id))
}

/** Page hooks only run on pages, so the mixin does not touch components. */
export const appPageThemeMixin = { onLoad: loaded, onShow: shown, onReady: drawn }
