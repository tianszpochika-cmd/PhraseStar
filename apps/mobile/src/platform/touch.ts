import { getUniRuntime } from './uni-runtime'

export type HapticStrength = 'light' | 'medium' | 'heavy'

/** A short tap from the phone itself. iOS drops it when system haptics are off. Browsers stay silent. */
export function haptic(strength: HapticStrength = 'light'): void {
  // #ifdef APP-PLUS
  try { (getUniRuntime() as unknown as { vibrateShort?: (options: { type: HapticStrength; fail: () => void }) => void }).vibrateShort?.({ type: strength, fail() { /* No haptic engine. */ } }) } catch { /* The page still works without it. */ }
  // #endif
}

/** For search boxes whose results are already on the page: the search key only puts the keyboard away. */
export function hideKeyboard(): void {
  (getUniRuntime() as unknown as { hideKeyboard?: () => void }).hideKeyboard?.()
}

interface TouchPoint { clientX?: number; clientY?: number; pageX?: number; pageY?: number }
interface TouchLike { touches?: ArrayLike<TouchPoint>; changedTouches?: ArrayLike<TouchPoint>; timeStamp?: number }
/** `edge` is a right swipe from the left edge. Without it that strip is left to the system back gesture. */
export interface SwipeActions { left?: () => void; right?: () => void; edge?: () => void; down?: () => void }

const DISTANCE = 56
const EDGE = 28
const LONGEST_MS = 900

/**
 * One-finger horizontal swipes, judged when the finger lifts. Nothing runs while it moves, so scrolling stays smooth
 * even though page events reach the App through a bridge. A mostly vertical, slow or two-finger gesture does nothing.
 */
export function createSwipe(actions: () => SwipeActions, now: () => number = Date.now) {
  let from: { x: number; y: number; at: number } | null = null
  const read = (list?: ArrayLike<TouchPoint>) => {
    const point = list?.[0]
    const x = point?.clientX ?? point?.pageX
    const y = point?.clientY ?? point?.pageY
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : null
  }
  return {
    start(event: unknown): void {
      held = false
      const { touches } = event as TouchLike
      const point = touches?.length === 1 ? read(touches) : null
      from = point && { ...point, at: now() }
    },
    cancel(): void { from = null },
    end(event: unknown): void {
      const begin = from
      from = null
      const { touches, changedTouches } = event as TouchLike
      const point = read(changedTouches)
      if (!begin || !point || (touches?.length ?? 0) > 0 || now() - begin.at > LONGEST_MS) return
      const dx = point.x - begin.x
      const dy = point.y - begin.y
      const { left, right, edge, down } = actions()
      let run: (() => void) | undefined
      if (Math.abs(dx) >= DISTANCE && Math.abs(dx) >= Math.abs(dy) * 1.8) run = dx < 0 ? left : begin.x <= EDGE ? edge : right
      else if (dy >= DISTANCE && dy >= Math.abs(dx) * 1.8) run = down
      if (!run) return
      haptic()
      run()
    },
  }
}

/** Lifting the finger after a long press still sends a click, so the row under it must not open as well. */
let held = false
export function afterHold(run: () => void): void {
  if (held) { held = false; return }
  run()
}

export interface QuickAction { label: string; run: () => void }

/** The system action sheet, so it follows the phone's own look and sits above the tab bar. */
export function openQuickActions(actions: QuickAction[], fromHold = false): void {
  if (!actions.length) return
  held = fromHold
  haptic('medium')
  const runtime = getUniRuntime() as unknown as { showActionSheet?: (options: { itemList: string[]; success: (result: { tapIndex: number }) => void; fail: () => void }) => void }
  runtime.showActionSheet?.({
    itemList: actions.map((action) => action.label),
    success: ({ tapIndex }) => { held = false; actions[tapIndex]?.run() },
    fail() { held = false },
  })
}
