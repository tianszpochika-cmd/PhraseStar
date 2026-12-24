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
  lockCopy?: string
  writeSwitch?: string
  dispositionOpen?: boolean
  casesState?: string
  independentRiskRoute?: boolean
  riskRedirect?: string
  dispositionButtons?: boolean
  auditVisible?: boolean
  auditSharedWithLearner?: boolean
  exportAllowed?: boolean
  tickets?: Array<{ ticketId?: string; information?: string; reply?: string | null; resolved?: boolean }>
  privacy?: ClosurePrivacy
  observation?: { productionReady?: boolean; anySchemaRollback?: boolean }
}

export function supportNotice(board: ClosureBoard | null): string {
  return board?.supportNumber ? `支持编号 ${board.supportNumber}` : ''
}

export function showsAuditToLearner(board: ClosureBoard | null): boolean {
  return board?.auditVisible === true || board?.auditSharedWithLearner === true
}
