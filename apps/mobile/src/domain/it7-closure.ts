export interface ClosurePrivacy {
  exportState?: string
  allComplete?: boolean
  dataDeleted?: boolean
  audioPolicyApproved?: boolean
  retentionDays?: number | null
  longTermCapture?: boolean
  workerGap?: boolean
  logoutCanRelogin?: boolean
  deletionPromptsRelogin?: boolean
  audioCopy?: string
  deletionCopy?: string
  sessionCopy?: string
}

export interface ClosureBoard {
  ticketCopy?: string
  supportNumber?: string
  auditVisible?: boolean
  auditSharedWithLearner?: boolean
  privacy?: ClosurePrivacy
}

export function supportNotice(board: ClosureBoard | null): string {
  return board?.supportNumber ? `支持编号 ${board.supportNumber}` : ''
}

export function showsAuditToLearner(board: ClosureBoard | null): boolean {
  return board?.auditVisible === true || board?.auditSharedWithLearner === true
}
