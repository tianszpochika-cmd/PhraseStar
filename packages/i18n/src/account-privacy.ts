/** Copy for personal data export and account deletion (ADR-0033), shared by learner web and mobile. */
const zh = {
  exportTitle: '导出我的数据',
  exportIntro: '把账号资料、学习记录和测评结果整理成一个文件，方便你查看或保存。',
  exportStart: '导出我的数据', exportAgain: '重新导出', exportWorking: '正在整理数据，通常不到一分钟。',
  exportDelayed: '有一部分数据暂时读不到，我们会继续重试，整理好后可以在这里下载。',
  exportReady: '文件已整理好，{date} 前可以下载。', exportDownload: '下载文件', exportDownloading: '正在下载…',
  exportSaved: '文件已保存。', exportExpired: '上次导出的文件已过期并删除，需要时可以重新导出。',
  exportFailed: '导出没有完成，请重试。', downloadFailed: '下载没有完成，请重试。',
  deleteTitle: '删除账号',
  deleteIntro: '提交后所有设备会立即退出登录。7 天内你可以重新登录并撤销；到期后账号和学习记录会被删除，无法恢复。',
  deleteKept: '依法需要保留的订单、支付和安全记录会去掉你的身份信息后保存。',
  deleteStart: '删除账号', deleteConfirmTitle: '确认删除账号？', deleteCheck: '我知道到期后账号和学习记录无法恢复',
  deleteSubmit: '确认删除', deleteAccepted: '已收到删除申请，所有设备已退出登录。{date} 前登录可以撤销。',
  pendingTitle: '账号将在 {date} 删除', pendingBody: '在这之前可以撤销。账号目前不能学习，仍可以导出数据。',
  pendingRunning: '账号正在删除，已经不能撤销。', cancelDeletion: '撤销删除', cancelled: '已撤销，账号恢复正常。',
  password: '登录密码', passwordHint: '为了确认是你本人，请输入登录密码。', confirm: '确认', back: '返回', working: '正在提交…',
  passwordWrong: '密码不正确，请重新输入。', passwordLimited: '尝试次数过多，请稍后再试。',
  readFailed: '暂时读不到导出和删除状态。', retry: '重试', failed: '没有提交成功，请重试。',
}
const en: typeof zh = {
  exportTitle: 'Export my data',
  exportIntro: 'Get your account details, learning records and results in one file.',
  exportStart: 'Export my data', exportAgain: 'Export again', exportWorking: 'Preparing your data. This usually takes less than a minute.',
  exportDelayed: 'Some data cannot be read right now. We will keep trying, and the file will appear here when it is ready.',
  exportReady: 'Your file is ready. Download it before {date}.', exportDownload: 'Download file', exportDownloading: 'Downloading…',
  exportSaved: 'File saved.', exportExpired: 'Your last file has expired and was removed. You can export again.',
  exportFailed: 'The export was not completed. Try again.', downloadFailed: 'The download was not completed. Try again.',
  deleteTitle: 'Delete account',
  deleteIntro: 'All devices are signed out as soon as you submit. You can sign in and cancel within 7 days. After that, your account and learning records are deleted and cannot be restored.',
  deleteKept: 'Order, payment and security records that the law requires us to keep are stored without your identity.',
  deleteStart: 'Delete account', deleteConfirmTitle: 'Delete your account?', deleteCheck: 'I understand that my account and learning records cannot be restored',
  deleteSubmit: 'Delete account', deleteAccepted: 'We received your request and signed out all devices. Sign in before {date} to cancel.',
  pendingTitle: 'Your account will be deleted on {date}', pendingBody: 'You can cancel before then. Learning is paused, and you can still export your data.',
  pendingRunning: 'Your account is being deleted. This can no longer be cancelled.', cancelDeletion: 'Cancel deletion', cancelled: 'Deletion cancelled. Your account is back to normal.',
  password: 'Password', passwordHint: 'Enter your password to confirm it is you.', confirm: 'Confirm', back: 'Back', working: 'Submitting…',
  passwordWrong: 'That password is not correct. Try again.', passwordLimited: 'Too many attempts. Try again later.',
  readFailed: 'Export and deletion status cannot be read right now.', retry: 'Retry', failed: 'The request was not submitted. Try again.',
}
export type AccountPrivacyCopy = typeof zh
export const accountPrivacyCopy = (locale: string): AccountPrivacyCopy => locale.startsWith('en') ? en : zh

/** Dates are shown in the reader's own time zone, down to the minute because a deadline depends on it. */
export function accountPrivacyDate(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(locale.startsWith('en') ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** What a refused password confirmation or request means to the person. */
export function accountPrivacyError(status: number, copy: AccountPrivacyCopy): string {
  if (status === 422) return copy.passwordWrong
  return status === 423 || status === 429 ? copy.passwordLimited : copy.failed
}
