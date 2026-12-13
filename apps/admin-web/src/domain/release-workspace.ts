import type { B9ReleaseWorkspaceItem } from '@englishflow/contracts'
export type ReleaseRow = B9ReleaseWorkspaceItem
export type ReleaseAction = ReleaseRow['allowedActions'][number]
type Can = (permission: string) => boolean
export function canPerform(can:Can, row:ReleaseRow|undefined, action:ReleaseAction):boolean {
  if (!row?.allowedActions.includes(action) || !can('admin.content.read')) return false
  switch (action) {
    case 'EDIT':
    case 'SUBMIT': return can('content:write') && row.status==='DRAFT' && (action==='EDIT' || !row.gaps.length)
    case 'REVIEW_L1': return can('content:review:first') && row.status==='IN_REVIEW' && row.reviewMode==='DUAL' && row.reviewRecords===0
    case 'REVIEW_L2': return can('content:review:final') && row.status==='IN_REVIEW' && row.reviewMode==='DUAL' && row.reviewRecords===1
    case 'PUBLISH': return can('content:publish') && !row.gaps.length && (row.reviewMode==='SIMPLE' || (row.status==='APPROVED' && row.reviewRecords===2))
    case 'SYNC': return can('content:publish') && row.catalogState==='PUBLISHING'
    case 'UNPUBLISH': return can('content:publish') && row.catalogState==='PUBLISHED'
    case 'FORCE_OFFLINE': return can('content:publish') && (row.catalogState==='PUBLISHED' || row.catalogState==='UNPUBLISHED')
    default: return false
  }
}
export function releaseState(row:ReleaseRow) {
  return row.catalogState==='PUBLISHED' || row.catalogState==='PUBLISHING' || row.catalogState==='SYNC_FAILED'
    ? row.catalogState : row.status==='IN_REVIEW' ? (row.reviewRecords===0?'REVIEW_L1':'REVIEW_L2') : row.status
}
