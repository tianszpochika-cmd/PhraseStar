const zh = {
  heading: '会员体验', admin: '会员沙盒', label: '本机模拟', disclaimer: '仅供合成账号验证。不会扣款、续费或开通正式权益。',
  active: '体验会员已生效', free: '免费体验', plan: '30 天体验会员', price: '模拟金额', order: '创建模拟订单',
  redeem: '兑换', activation: '输入测试激活码', orderList: '我的模拟订单', grants: '会员权益', until: '有效期至',
  empty: '暂无模拟订单', missingSku: '请先在后台发布本机测试套餐。', noGrant: '暂无会员权益',
  sample: '会员示例课 · 调整会议时间', sampleBody: 'Would you mind moving the meeting to Tuesday?\n能否把会议改到周二？用 mind 加动名词委婉地提出请求。',
  pay: '模拟付款', refund: '模拟退款', cancel: '取消订单', refreshed: '操作完成', reload: '刷新', loading: '正在读取…',
  unavailable: '本机沙盒暂不可用，请稍后重试。', invalid: '输入格式有误，请检查后再试。',
  conflict: '状态已变化，或激活码已过期、已兑换或已作废。请刷新后重试。', denied: '仅限获授权的本机测试账号。',
  failed: '暂时无法确认结果。请重试以核对原操作。', retry: '重试原操作', matched: '账实一致', mismatch: '对账有差异',
  codes: '测试激活码', issue: '生成 7 天有效激活码', publish: '发布体验套餐', recheck: '对账', revoke: '作废',
  emptyCodes: '尚未生成测试码', allOrders: '本机模拟订单', close: '清除明码', detail: '订单号', codeRef: '编号',
  oneTime: '明码仅显示一次。请交给指定测试学员，关闭或刷新后无法找回。', replay: '已核对原操作，未重复执行。',
  state: { CREATED:'待付款', CANCELLED:'已取消', PAID:'已付款', REFUNDED:'已退款', ACTIVE:'生效中', REVOKED:'已撤销',
    EXPIRED:'已过期', REDEEMED:'已兑换', AVAILABLE:'可使用', ORDER:'订单', ACTIVATION_CODE:'激活码' },
}
const en: typeof zh = {
  heading: 'Membership trial', admin: 'Membership sandbox', label: 'Local simulation',
  disclaimer: 'For synthetic accounts only. No charge, renewal or production access.',
  active: 'Trial membership active', free: 'Free access', plan: '30-day trial membership', price: 'Simulated amount',
  order: 'Create trial order', redeem: 'Redeem', activation: 'Enter a test activation code', orderList: 'My trial orders',
  grants: 'Access grants', until: 'Until', empty: 'No trial orders yet', missingSku: 'Publish the local trial plan in Admin first.',
  noGrant: 'No access grants yet', sample: 'Sample lesson · Reschedule a meeting',
  sampleBody: 'Would you mind moving the meeting to Tuesday?\nUse mind with a gerund to make a polite request.',
  pay: 'Simulate payment', refund: 'Simulate refund', cancel: 'Cancel order', refreshed: 'Saved', reload: 'Refresh',
  loading: 'Loading…', unavailable: 'Local sandbox unavailable. Try again later.', invalid: 'Check the input and try again.',
  conflict: 'The record changed or the code is invalid, expired, redeemed or revoked. Refresh to try again.',
  denied: 'An authorized local test account is required.', failed: 'Could not confirm the result. Retry to check the original request.',
  retry: 'Retry request', matched: 'Reconciled', mismatch: 'Reconciliation mismatch', codes: 'Test activation codes',
  issue: 'Issue a code valid for 7 days', publish: 'Publish trial plan', recheck: 'Reconcile', revoke: 'Revoke',
  emptyCodes: 'No test codes yet', allOrders: 'Local trial orders', close: 'Clear visible code', detail: 'Order ID', codeRef: 'Reference',
  oneTime: 'Shown once. Give it to the designated tester. It cannot be retrieved after closing or reloading.',
  replay: 'Original request confirmed. No action was repeated.',
  state: { CREATED:'Awaiting payment', CANCELLED:'Cancelled', PAID:'Paid', REFUNDED:'Refunded', ACTIVE:'Active', REVOKED:'Revoked',
    EXPIRED:'Expired', REDEEMED:'Redeemed', AVAILABLE:'Available', ORDER:'Order', ACTIVATION_CODE:'Activation code' },
}
export function localCommerceCopy(locale:string) { return locale.startsWith('en') ? en : zh }
export function localCommerceStatus(copy:typeof zh, name:string) {
  return Object.hasOwn(copy.state,name) ? copy.state[name as keyof typeof copy.state] : name
}
export function localCommercePrice(minor:number,locale:string) {
  return new Intl.NumberFormat(locale,{style:'currency',currency:'CNY'}).format(minor / 100)
}
export function localCommerceDate(value:string,locale:string) {
  return new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(new Date(value))
}
