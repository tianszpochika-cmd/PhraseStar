import {createHash} from 'node:crypto'

// The frozen registry remains the exact input before the native Phase 2 worker.
// Pin the complete extension independently: omitted, reordered, or changed
// entries, including aliases for this port, must all fail.
export const extendedPortsSha256='aa919b9c2b0e3b4a7f49dbe36b384d2ab3fcedab9de1207b4de1d8d05c44fe19'
const digest=registry=>createHash('sha256').update(JSON.stringify(registry)).digest('hex')
export function localPortInventory(registry) {
  const original=structuredClone(registry)
  const worker=original.services?.['qwen-local']
  if (original.services) delete original.services['qwen-local']
  return {full:digest(registry),frozen:digest(original),
    localOnly:worker?.phase==='phase-2' && worker?.protocol==='http' && worker?.port===18101 && registry.host==='127.0.0.1'}
}
