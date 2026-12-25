/**
 * The App logic layer is a bare JavaScript engine without these browser APIs.
 * vite.config.ts loads this file before every page, in App builds only.
 * No random source is added: callers already have their own fallback for request ids.
 */
import 'core-js/web/url'
import 'core-js/web/url-search-params'
import { sha256 } from './sha256'

function encodeUtf8(value = ''): Uint8Array {
  const bytes: number[] = []
  for (const character of String(value)) {
    let code = character.codePointAt(0)!
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63))
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
  }
  return new Uint8Array(bytes)
}

async function digest(algorithm: string | { name: string }, data: ArrayBuffer | ArrayBufferView): Promise<ArrayBuffer> {
  const name = typeof algorithm === 'string' ? algorithm : algorithm.name
  if (name.toUpperCase() !== 'SHA-256') throw new Error(`Unsupported digest: ${name}`)
  const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
  return sha256(bytes).buffer as ArrayBuffer
}

export function installAppRuntime(target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): void {
  if (typeof target.TextEncoder !== 'function') {
    target.TextEncoder = class { readonly encoding = 'utf-8'; encode(value?: string): Uint8Array { return encodeUtf8(value) } }
  }
  const current = target.crypto as { subtle?: unknown } | undefined
  if (!current) target.crypto = { subtle: { digest } }
  else if (!current.subtle) Object.defineProperty(current, 'subtle', { value: { digest }, configurable: true })
}

installAppRuntime()
