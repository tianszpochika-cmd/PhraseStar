/**
 * Pinia 2 imports Vue through vue-demi. Its `export * from 'vue'` makes the App
 * bundler emit a bare `vue` variable that the native runtime does not have, so
 * the app stops at a blank page. Named exports avoid that; the list is what Pinia uses.
 */
export {
  computed, effectScope, getCurrentInstance, getCurrentScope, hasInjectionContext, inject, isReactive, isRef,
  markRaw, nextTick, onScopeDispose, reactive, ref, toRaw, toRef, toRefs, unref, watch,
} from 'vue'

export const isVue2 = false
export const isVue3 = true

type Target = Record<PropertyKey, unknown> | unknown[]

export function set<T>(target: Target, key: PropertyKey, value: T): T {
  if (Array.isArray(target)) {
    const index = Number(key)
    target.length = Math.max(target.length, index)
    target.splice(index, 1, value)
  } else {
    target[key] = value
  }
  return value
}

export function del(target: Target, key: PropertyKey): void {
  if (Array.isArray(target)) target.splice(Number(key), 1)
  else delete target[key]
}
