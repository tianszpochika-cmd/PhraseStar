import type { PlacementEditionCommand, PlacementEditionItem, PlacementEditionItems,
  PlacementEditionReceipt, PlacementEditionWorkspace } from '@englishflow/contracts'
import { adminClient } from './client'

const path = '/admin/content-commands/placement/editions'
export async function readEdition(version?: number) {
  const {data} = await adminClient.request<{data: PlacementEditionWorkspace}>(
    path + (version ? '?version=' + version : ''), {handleForbiddenLocally: true})
  if (!Number.isSafeInteger(data.revision) || !Array.isArray(data.editions)
      || (version && data.selected?.version !== version)) throw new Error('Incomplete placement workspace')
  return data
}

export async function changeEdition(command: PlacementEditionCommand, key: string) {
  const {data} = await adminClient.request<{data: PlacementEditionReceipt}>(path, {
    method: 'POST', body: command, headers: {'Idempotency-Key':key}, handleForbiddenLocally: true,
  })
  if (data.revision !== command.expectedRevision + 1 || !Number.isSafeInteger(data.version))
    throw new Error('Invalid edition receipt')
  return data
}

const nonempty = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const distinct = (values: string[]) => new Set(values.map(v => v.trim().toLowerCase())).size === values.length
export function validItems(rows: readonly PlacementEditionItem[]): rows is PlacementEditionItems {
  return Array.isArray(rows) && rows.length > 0 && rows.length <= 100 && rows.every((q: PlacementEditionItem) =>
    q && typeof q.code === 'string' && /^[A-Za-z0-9._-]{2,64}$/.test(q.code) && /^[ABC][12]$/.test(q.level)
    && (q.goalCode === undefined || /^[a-zA-Z0-9._:-]{1,64}$/.test(q.goalCode))
    && ['VOCABULARY','BASIC_GRAMMAR','READING','LISTENING'].includes(q.dimension)
    && nonempty(q.skill,120) && nonempty(q.stem,4096)
    && nonempty(q.explanation?.['zh-CN'],1000) && nonempty(q.explanation?.['en-US'],1000)
    && Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 32
    && q.options.every(o => o && typeof o.optionId === 'string' && /^[a-z][a-z0-9._:-]{0,63}$/.test(o.optionId)
      && nonempty(o.label,512))
    && distinct(q.options.map(o => o.optionId)) && distinct(q.options.map(o => o.label))
    && q.options.some(o => o.optionId === q.correctOption))
    && distinct(rows.map(q=>q.code)) && distinct(rows.map(q=>q.stem))
}

export function parseEdition(text: string): {title: string, items: PlacementEditionItems} {
  const input = JSON.parse(text)
  if (input?.source !== 'LOCAL_SYNTHETIC' || !nonempty(input.title,160) || !validItems(input.items))
    throw new TypeError('Invalid synthetic edition')
  return {title: input.title, items: input.items}
}
