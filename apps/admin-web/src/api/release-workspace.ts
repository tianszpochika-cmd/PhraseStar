import {adminClient} from './client'
import type {ReleaseRow} from '../domain/release-workspace'

type Page = {data:readonly ReleaseRow[];meta:{hasMore:boolean;nextCursor?:string|null}}
/** Fetch all visible releases or fail without showing a partial work queue. */
export async function readWorkspace():Promise<ReleaseRow[]> {
  const rows:ReleaseRow[]=[]
  const visited=new Set<string>()
  let cursor=''
  for (;;) {
    const page:Page=await adminClient.request<Page>('/admin/content-commands?kind=RELEASE&pageSize=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''))
    if(!Array.isArray(page.data) || !page.meta || typeof page.meta.hasMore!=='boolean'
      || page.data.some(r=>!r.contentCode || !Number.isSafeInteger(r.stateVersion) || !Array.isArray(r.allowedActions) || !Array.isArray(r.gaps))) throw new Error('INVALID_RELEASE_PAGE')
    rows.push(...page.data)
    if(!page.meta.hasMore) return rows
    cursor=page.meta.nextCursor??''
    if(!cursor || visited.has(cursor) || visited.size>=99) throw new Error('INVALID_RELEASE_CURSOR')
    visited.add(cursor)
  }
}
