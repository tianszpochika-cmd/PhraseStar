import type { ContentItemRow } from '../api/content-items'

export type ExportIssue = 'range' | 'unsafe' | 'duplicate' | 'size' | 'excel' | 'incompatible'
export class ItemExportError extends Error {
  constructor(readonly issue: ExportIssue, readonly position?: number) { super(issue) }
}

const utf8 = new TextEncoder()
const maxBytes = 2 * 1024 * 1024
const columns = ['kind', 'stem', 'fields', 'sourceCode', 'licenseCode'] as const
const kinds = new Set(['QUESTION', 'EXAMPLE', 'GRAMMAR_POINT', 'PASSAGE', 'EXERCISE', 'DICTATION', 'SHADOWING'])
const privateKey = /^(?:[A-Za-z]*token|password|secret|privateKey|authorization|authorizationEvidenceRef|readingRuleSeal|tenantId|principalId|actor|reviewTrail|createdBy|updatedBy|owner|permissions?|roles?|__proto__|constructor|prototype)$/i
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u

// Preserve literal data, including field order on arrays. Sorting object keys catches duplicate
// items even if the server has returned different JSON key orders.
function fields(value: unknown, position: number, depth = 0): unknown {
  const fail = () => new ItemExportError('unsafe', position)
  if (depth > 32) throw fail()
  if (typeof value === 'string') {
    if (invalidText.test(value)) throw fail()
    return value
  }
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) return value
  if (Array.isArray(value)) return value.map(entry => fields(entry, position, depth + 1))
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw fail()
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => {
    if (privateKey.test(key) || invalidText.test(key)) throw fail()
    return [key, fields(entry, position, depth + 1)]
  }))
}

export function itemExport(rows: readonly ContentItemRow[], packCode: string, format: 'xlsx' | 'json'): Uint8Array {
  if (!rows.length || rows.length > 100) throw new ItemExportError('range')
  const seen = new Set<string>()
  const data = rows.map((row, index) => {
    const position = index + 1
    const { kind, stem, sourceCode, licenseCode } = row
    if (row.packCode !== packCode || !kinds.has(kind) || !stem.trim() || stem.length > 2048
        || !row.fields || Array.isArray(row.fields) || typeof row.fields !== 'object'
        || [sourceCode,licenseCode].some(value => value != null && (typeof value !== 'string' || value.length > 128))) {
      throw new ItemExportError('incompatible', position)
    }
    if ([stem,sourceCode,licenseCode].some(value => value && (value !== value.trim() || invalidText.test(value)))) {
      throw new ItemExportError('unsafe', position)
    }
    const payload = fields(row.fields, position)
    const identity = JSON.stringify([kind,stem,payload])
    if (seen.has(identity)) throw new ItemExportError('duplicate',position)
    seen.add(identity)
    return { kind, stem, fields: payload, ...(sourceCode ? {sourceCode} : {}), ...(licenseCode ? {licenseCode} : {}) }
  })
  const json = utf8.encode(JSON.stringify(data))
  if (json.byteLength > maxBytes) throw new ItemExportError('size')
  if (format === 'json') return json
  // Keep the workbook compatible with scripts/content/xlsx_to_jsonl.py, including its
  // no-formulas policy. Unsafe spreadsheet text can still be exported as literal JSON.
  const table = [columns, ...data.map((item,index) => {
    const cells = columns.map(name => name === 'fields' ? JSON.stringify(item.fields) : item[name] ?? '')
    if (cells.some(cell => cell.length > 32767 || /^[\s\u200b\ufeff]*[=+@-]/u.test(cell) || /_x[0-9a-f]{4}_/i.test(cell))) {
      throw new ItemExportError('excel',index + 1)
    }
    return cells
  })]
  const result = workbook(table)
  if (result.byteLength > maxBytes) throw new ItemExportError('size')
  return result
}

function escapeXml(text: string) {
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\r','&#13;')
}

// One worksheet of inline strings. The fixed package has no formula cells, links, macros,
// imported fragments or custom XML. The same strict importer is exercised in the round-trip tests.
function workbook(rows: readonly (readonly string[])[]) {
  const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const relationship = (type: string, target: string) =>
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
      rel + '/' + type + '" Target="' + target + '"/></Relationships>'
  const cells = rows.map((row,r) => '<row r="' + (r+1) + '">' +
    row.map((cell,c) => '<c t="inlineStr" r="' + 'ABCDE'[c] + (r+1) + '"><is><t xml:space="preserve">' +
      escapeXml(cell) + '</t></is></c>').join('') + '</row>').join('')
  return zipParts({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': relationship('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml': '<workbook xmlns="' + sheet + '" xmlns:r="' + rel +
      '"><sheets><sheet name="Items" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': relationship('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + sheet + '"><cols>' +
      '<col min="1" max="1" width="22" customWidth="1"/><col min="2" max="3" width="52" customWidth="1"/>' +
      '<col min="4" max="5" width="28" customWidth="1"/></cols><sheetData>' + cells + '</sheetData></worksheet>',
  })
}

// The admin app has no workbook or archive dependency. A bounded stored ZIP needs only
// fixed-size local headers, central records, and a checksum for each of the five static parts.
function zipParts(parts: Record<string,string>) {
  const entries = Object.entries(parts).map(([name,content]) => ({name:utf8.encode(name), bytes:utf8.encode(content)}))
  const total = entries.reduce((n,part) => n + 30 + 46 + part.name.length * 2 + part.bytes.length,22)
  if (total > maxBytes) throw new ItemExportError('size')
  const result = new Uint8Array(total)
  const view = new DataView(result.buffer)
  let offset = 0
  const u16 = (value: number) => { view.setUint16(offset,value,true); offset += 2 }
  const u32 = (value: number) => { view.setUint32(offset,value,true); offset += 4 }
  const append = (bytes: Uint8Array) => { result.set(bytes,offset); offset += bytes.length }
  const records = entries.map(({name,bytes}) => {
    let crc = 0xffffffff
    for (const byte of bytes) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
    }
    const header = () => {
      u16(20); u16(0); u16(0); u16(0); u16(33)
      u32(crc ^ 0xffffffff); u32(bytes.length); u32(bytes.length); u16(name.length); u16(0)
    }
    const local = offset
    u32(0x04034b50); header(); append(name); append(bytes)
    return () => {
      u32(0x02014b50); u16(20); header()
      u16(0); u16(0); u16(0); u32(0); u32(local); append(name)
    }
  })
  const central = offset
  for (const writeRecord of records) writeRecord()
  const length = offset - central
  u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length); u32(length); u32(central); u16(0)
  return result
}

export function downloadFile(bytes: Uint8Array, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type}))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
