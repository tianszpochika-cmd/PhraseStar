/** File handling is limited to text. All writes still use the owner's preflight and command API. */
import type { BatchEntry } from '../api/content-items'

export type BatchMessage = (key: string, values?: Record<string, unknown>) => string
const kinds = new Set(['QUESTION', 'EXAMPLE', 'GRAMMAR_POINT', 'PASSAGE', 'EXERCISE', 'DICTATION', 'SHADOWING'])
const columns = ['kind', 'stem', 'fields', 'sourceCode', 'licenseCode']
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const limit = 2 * 1024 * 1024
export const batchFileLimit = limit

function decode(value: string, row: number, t: BatchMessage): unknown {
  try { return JSON.parse(value) }
  catch { throw new Error(t('itemImport.json', { row })) }
}

// Excel's UTF-8 CSV uses doubled quotes and allows commas and CRLF in quoted fields.
function csvRows(text: string, t: BatchMessage): string[][] {
  const rows: string[][] = []
  let cells: string[] = []
  let value = ''
  let quoted = false
  let closed = false
  function invalid(): never { throw new Error(t('itemImport.csv', { row: rows.length + 1 })) }
  for (let i = 0; i <= text.length; ++i) {
    const ch = text[i] ?? '\n'
    if (quoted) {
      if (ch !== '"') value += ch
      else if (text[i + 1] === '"') { value += '"'; ++i }
      else { quoted = false; closed = true }
      continue
    }
    if (ch === ',' || ch === '\r' || ch === '\n') {
      cells.push(value)
      if (cells.length > columns.length) invalid()
      closed = false
      value = ''
      if (ch === ',') continue
      if (ch === '\r' && text[i + 1] === '\n') ++i
      if (cells.length > 1 || cells[0].trim()) rows.push(cells)
      if (rows.length > 101) throw new Error(t('itemImport.count'))
      cells = []
    } else if (closed) invalid()
    else if (ch === '"') {
      if (value) invalid()
      quoted = true
    } else value += ch
  }
  if (quoted) invalid()
  return rows
}

export function parseItemBatch(input: string, pack: string, t: BatchMessage): BatchEntry[] {
  const text = input.trim()
  if (!text || text.length > limit) throw new Error(t('itemImport.size'))
  const csv = /^"?kind"?,/i.test(text)
  let rows: unknown[]
  if (csv) {
    const [header, ...data] = csvRows(text, t)
    if (![3,5].includes(header.length) || header.some((cell, index) => cell !== columns[index])) {
      throw new Error(t('itemImport.header'))
    }
    rows = data.map((cells, index) => {
      if (cells.length !== header.length) throw new Error(t('itemImport.csv', { row: index + 2 }))
      const [kind, stem, fields, sourceCode, licenseCode] = cells
      return { kind, stem, fields: decode(fields, index + 2, t), sourceCode, licenseCode }
    })
  } else if (text.startsWith('[')) {
    const array = decode(text, 1, t)
    if (!Array.isArray(array)) throw new Error(t('itemImport.count'))
    rows = array
  } else {
    rows = text.split(/\r?\n/).map((line, index) => decode(line, index + 1, t))
  }
  if (rows.length < 1 || rows.length > 100) throw new Error(t('itemImport.count'))
  const seen = new Set<string>()
  return rows.map((entry, index) => {
    const row = index + (csv ? 2 : 1)
    const fail = () => new Error(t('itemImport.row', { row }))
    if (!record(entry)) throw fail()
    const nested = Object.hasOwn(entry,'item')
    if (nested && (entry.contentCode !== pack || Object.keys(entry).some(k => !['contentCode','item'].includes(k)))) throw fail()
    const item = nested ? entry.item : entry
    if (!record(item) || Object.keys(item).some(k => !columns.includes(k))) throw fail()
    const kind = typeof item.kind === 'string' ? item.kind.trim().toUpperCase() : ''
    const stem = typeof item.stem === 'string' ? item.stem.trim() : ''
    if (!kinds.has(kind) || !stem || !record(item.fields)) throw fail()
    for (const key of ['sourceCode','licenseCode']) {
      if (item[key] !== undefined && typeof item[key] !== 'string') throw fail()
    }
    const unique = JSON.stringify([kind,stem,item.fields])
    if (seen.has(unique)) throw new Error(t('itemImport.duplicate',{row}))
    seen.add(unique)
    const payload: Record<string, unknown> = { kind, stem, fields: item.fields }
    for (const key of ['sourceCode','licenseCode']) {
      if (typeof item[key] === 'string' && item[key].trim()) payload[key] = item[key].trim()
    }
    return { contentCode: pack, item: payload }
  })
}

export function canApplyItems(receipt: Record<string, unknown> | null, checked: string, current: string): boolean {
  return checked === current && receipt?.dryRun === true && receipt.invalid === 0 && receipt.failed === 0
    && typeof receipt.ready === 'number' && receipt.ready > 0 && typeof receipt.skipped === 'number'
    && receipt.ready + receipt.skipped === receipt.total
}
