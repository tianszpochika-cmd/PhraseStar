const zh = {
  moreCases:'加载更多案件',moreTasks:'加载更多审批记录',
  title:'风控与人工恢复演练', badge:'本机合成数据', cases:'模拟风险案件', approvals:'审批和执行记录',
  description:'每份申请限时 10 分钟，申请、审批和执行必须由不同人员完成。隔离仅针对本机样本。重放授权交给独立演练程序，不读取业务死信。',
  reload:'刷新记录', retry:'重试原请求', emptyCase:'暂无演练样本', emptyTask:'还没有恢复或导出申请',
  caseRef:'案件', jobRef:'申请', trace:'追踪编号', until:'截止', isolated:'仅样本已隔离', expired:'该申请已过期，请发起新申请。',
  denied:'当前账号无权执行此操作。', unavailable:'未能核对最新记录，请稍后重试。', conflict:'样本或审批状态已改变，请刷新后重试。',
  missing:'该演练记录不可用。', invalid:'返回的演练记录不完整，请刷新重试。', approvedRun:'已获重放许可，等待隔离演练程序。', done:'操作已记录。',
  confirmation:'请核对所选申请后确认。', cancel:'取消', confirm:'确认', download:'下载脱敏 JSON', downloaded:'已生成脱敏报告下载。请在使用后删除本机副本。',
  action:{FILE:'新建模拟案件',TRIAGE:'分诊',ISOLATE:'隔离样本',ESCALATE:'升级至审计',CLOSE:'结案',REQUEST_EXPORT:'申请脱敏导出',REQUEST_REPLAY:'申请隔离重放',
    APPROVE:'批准',REJECT:'拒绝',EXECUTE:'执行已批申请',APPLY:'记录处理结果',COMPENSATE:'补偿演练',DOWNLOAD:'下载脱敏报告'},
  state:{OPEN:'待分诊',TRIAGED:'已分诊',ACTIONED:'已隔离',ESCALATED:'已升级',CLOSED:'已结案',REPLAY:'隔离重放',EXPORT:'脱敏导出',
    REQUESTED:'待审批',APPROVED:'已批准',REJECTED:'已拒绝',EXECUTED:'已执行',EXPIRED:'已过期',NONE:'暂无回执',APPLIED:'已应用一次',COMPENSATED:'已补偿'},
}
const en:typeof zh = {
  title:'Risk and recovery rehearsal',badge:'Local synthetic data',cases:'Sample risk cases',approvals:'Approvals and actions',
  description:'Approvals expire in 10 minutes. Separate people must request, review and execute each action. Isolation affects sample records only. A separate drill handles authorized replays without reading business dead letters.',
  reload:'Refresh',retry:'Retry request',emptyCase:'No sample cases yet',emptyTask:'No recovery or export requests yet',
  moreCases:'Load more cases',moreTasks:'Load more approvals',
  caseRef:'Case',jobRef:'Request',trace:'Trace',until:'Expires',isolated:'Sample isolated',expired:'Request expired. Start a new request.',
  denied:'You do not have permission for this action.',unavailable:'Could not verify current status. Try again shortly.',conflict:'The record changed. Refresh and try again.',
  missing:'Rehearsal record unavailable.',invalid:'Incomplete local response. Refresh and try again.',approvedRun:'Replay authorized. Waiting for the isolated drill.',done:'Action recorded.',
  confirmation:'Check the selected request before confirming.',cancel:'Cancel',confirm:'Confirm',download:'Download redacted JSON',downloaded:'Redacted download prepared. Delete the local copy after use.',
  action:{FILE:'Create sample',TRIAGE:'Triage',ISOLATE:'Isolate sample',ESCALATE:'Escalate to audit',CLOSE:'Close case',REQUEST_EXPORT:'Request export',REQUEST_REPLAY:'Request replay',
    APPROVE:'Approve',REJECT:'Reject',EXECUTE:'Execute approval',APPLY:'Record outcome',COMPENSATE:'Compensate',DOWNLOAD:'Download redacted report'},
  state:{OPEN:'Open',TRIAGED:'Triaged',ACTIONED:'Isolated',ESCALATED:'Escalated',CLOSED:'Closed',REPLAY:'Isolated replay',EXPORT:'Redacted export',
    REQUESTED:'Pending review',APPROVED:'Approved',REJECTED:'Rejected',EXECUTED:'Executed',EXPIRED:'Expired',NONE:'No receipt',APPLIED:'Applied once',COMPENSATED:'Compensated'},
}
export const localOperationsCopy = (locale:string) => locale.startsWith('en') ? en : zh
