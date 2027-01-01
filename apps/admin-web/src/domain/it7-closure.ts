export interface ClosureBoard {
  lockCopy?: string
  writeSwitch?: string
  dispositionOpen?: boolean
  casesState?: string
  independentRiskRoute?: boolean
  riskRedirect?: string
  dispositionButtons?: boolean
  reportsReadOnly?: boolean
  auditVisible?: boolean
  auditSharedWithLearner?: boolean
  exportAllowed?: boolean
  supportNumber?: string
  observation?: { productionReady?: boolean; anySchemaRollback?: boolean; secretsLogged?: boolean }
}

export function governanceNotice(board: ClosureBoard | null): string {
  if (board?.casesState === 'FORBIDDEN') return '没有查看治理区的权限。'
  if (board?.casesState === 'NO_CASES') return '还没有需要处理的案件。'
  if (board?.casesState === 'HAS_CASES') {
    return board.dispositionOpen === true
      ? '处置功能已开放，可以分诊、隔离、升级或关闭案件。'
      : '处置功能没有开放，目前只能查看。'
  }
  return board?.lockCopy || '处置功能没有开放。可以查看理由、影响和恢复条件，不会锁定账号或内容。'
}

export function legacyDispositionRefusal(board: ClosureBoard | null): string {
  if (board?.dispositionOpen === true) return ''
  return '处置功能没有开放，旧的处置入口已关闭。'
}

export function routeNotice(board: ClosureBoard | null): string {
  if (board?.independentRiskRoute === false) return '风险案件在本页处理，/risk 会转到这里。'
  return '风险案件在本页处理，/risk 会转到这里。'
}

export function auditNotice(board: ClosureBoard | null): string {
  const ready = board?.observation?.productionReady === true ? '已可生产发布' : '还没有发布证据，不能标成已可生产发布。'
  const rollback = board?.observation?.anySchemaRollback === true ? '任意库变更可回滚' : '数据库变更不一定都能直接回滚。'
  const share = board?.auditSharedWithLearner === true ? '会分享给学习端' : '内部审计不提供给学习端。'
  const exportCopy = board?.exportAllowed === true ? '当前身份可以发起内部导出检查。' : '导出需要单独授权。'
  return [ready, rollback, share, exportCopy].join('')
}
