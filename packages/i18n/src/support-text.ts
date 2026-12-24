/** Copy for plain text support tickets (ADR-0034), shared by learner web and mobile. */
const zh = {
  composeTitle: '向客服提问', composeIntro: '写下遇到的问题，客服会在这里回复你。',
  category: '问题类型', message: '问题描述', messageHint: '请写清在哪个页面、做了什么、看到了什么。不要填写密码或身份证号。',
  count: '{count}/2000', submit: '提交', submitting: '正在提交…', submitted: '已提交，客服回复后会显示在工单里。',
  required: '请先写下问题。', failed: '没有提交成功，内容还在，请重试。', limited: '提交太频繁，请稍后再试。',
  conversation: '沟通记录', you: '你', support: '客服', reply: '补充说明', replyHint: '还有要补充的，写在这里。',
  send: '发送', sending: '正在发送…', sent: '已发送。', closed: '工单已关闭，不能再补充。有新问题请重新提交。',
  resolvedHint: '客服已标记为解决。如果还有问题，补充后会重新处理。',
  legacy: '这张旧工单没有保存问题内容，只能查看状态。', readFailed: '暂时读不到沟通记录。', retry: '重试', loading: '正在读取…',
  changed: '工单状态已变化，已为你刷新。',
}
const en: typeof zh = {
  composeTitle: 'Ask support', composeIntro: 'Describe the problem and support will reply here.',
  category: 'Topic', message: 'What happened', messageHint: 'Tell us which page you were on, what you did and what you saw. Do not include passwords or ID numbers.',
  count: '{count}/2000', submit: 'Submit', submitting: 'Submitting…', submitted: 'Submitted. The reply will appear in your ticket.',
  required: 'Describe the problem first.', failed: 'Not submitted. Your text is still here. Try again.', limited: 'Too many requests. Try again later.',
  conversation: 'Messages', you: 'You', support: 'Support', reply: 'Add a message', replyHint: 'Anything to add? Write it here.',
  send: 'Send', sending: 'Sending…', sent: 'Sent.', closed: 'This ticket is closed. Submit a new one if you have another question.',
  resolvedHint: 'Support marked this as resolved. If it is not, add a message and we will look again.',
  legacy: 'The text of this older ticket was not kept. Only its status can be viewed.', readFailed: 'Messages cannot be read right now.', retry: 'Retry', loading: 'Loading…',
  changed: 'The ticket has changed and was refreshed.',
}
export type SupportTextCopy = typeof zh
export const supportTextCopy = (locale: string): SupportTextCopy => locale.startsWith('en') ? en : zh

/** Most common first; the server accepts the same six. */
export const SUPPORT_CATEGORIES = ['TECHNICAL', 'CONTENT_CORRECTION', 'LEARNING_DATA', 'ACCOUNT_ACCESS', 'BILLING', 'PRIVACY_REQUEST'] as const
export type SupportCategory = typeof SUPPORT_CATEGORIES[number]
const categories: Record<SupportCategory, [string, string]> = {
  TECHNICAL: ['使用问题', 'Using the app'], CONTENT_CORRECTION: ['内容有误', 'Content error'], LEARNING_DATA: ['学习记录', 'Learning records'],
  ACCOUNT_ACCESS: ['账号登录', 'Account access'], BILLING: ['订单与权益', 'Orders and benefits'], PRIVACY_REQUEST: ['隐私与数据', 'Privacy and data'],
}
export const supportCategory = (code: SupportCategory, locale: string): string => categories[code][locale.startsWith('en') ? 1 : 0]

/** Same limit as the server: 1 to 2000 characters after trimming. */
export const SUPPORT_TEXT_LIMIT = 2000

export function supportTextError(status: number, copy: SupportTextCopy): string {
  return status === 429 ? copy.limited : status === 409 ? copy.changed : copy.failed
}
