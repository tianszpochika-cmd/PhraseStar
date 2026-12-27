const zh = {
  newer:'有新回复，请刷新会话后再确认已读。',reload:'刷新会话',
  inbox:'客服回复',more:'查看更多工单',view:'打开工单',clear:'暂无未读客服回复。',pageClear:'已查看的工单暂无未读回复。',
  inboxNote:'仅汇总本人的文字工单。请在工单详情中查看回复并确认已读。',
  login:'请重新登录后查看回复。',denied:'当前账号无权查看客服回复。',unavailable:'暂时无法读取客服回复，请刷新。',
  open:'本机附件与回复提醒', staff:'本机附件预览', close:'收起', refresh:'刷新', retry:'重试原操作', loading:'正在核对工单…',
  empty:'暂无附件', unread:'未读客服回复', ack:'标为已读', attach:'选择合成文本文件', cancel:'取消选择',
  upload:'确认仅含合成内容并上传', revoke:'撤回附件', limit:'每单最多 2 个 UTF-8 文本文件，每个不超过 1 KiB。请勿上传个人信息、凭据、链接或标记。',
  source:'仅供本机联调。纯文本预览，不提供公开链接。', bytes:'字节',
  PENDING:'等待确认', REVOKING:'正在撤回，预览已关闭', UNAVAILABLE:'预览暂不可用', READY:'私有文本',
  error:{denied:'当前账号无权查看附件。',conflict:'工单或附件状态已变化，请刷新后重试。',unavailable:'暂时无法确认，请稍后重试。',
    invalid:'请选择不超过 1 KiB 的 UTF-8 .txt 文件，移除链接、标记、控制符和个人信息。',missing:'工单或附件已不可见。'},
}
const en:typeof zh = {
  newer:'A new reply arrived. Refresh the conversation before marking it as read.',reload:'Refresh conversation',
  inbox:'Support replies',more:'Check more tickets',view:'Open ticket',clear:'No unread support replies.',pageClear:'No unread replies on the pages checked so far.',
  inboxNote:'Only your text tickets are shown. Review replies and mark them as read in the ticket.',
  login:'Sign in again to check replies.',denied:'You do not have access to support replies.',unavailable:'Could not load support replies. Refresh to try again.',
  open:'Local files and reply reminders', staff:'Local file preview', close:'Collapse', refresh:'Refresh', retry:'Retry request', loading:'Checking ticket…',
  empty:'No attachments', unread:'Unread replies', ack:'Mark as read', attach:'Choose synthetic text', cancel:'Clear selection',
  upload:'Confirm synthetic content and upload', revoke:'Revoke file', limit:'Up to two UTF-8 .txt files per ticket, 1 KiB each. Exclude personal information, credentials, links and markup.',
  source:'Local test only. Private plain-text previews have no public URL.', bytes:'bytes',
  PENDING:'Pending',REVOKING:'Revoking. Preview closed.',UNAVAILABLE:'Preview unavailable',READY:'Private text',
  error:{denied:'No access to this attachment.',conflict:'Ticket or file changed. Refresh and try again.',unavailable:'Could not confirm. Try again later.',
    invalid:'Choose a UTF-8 .txt file up to 1 KiB. Remove links, markup, control characters and personal data.',missing:'The ticket or file is no longer available.'},
}
export const localTicketCopy = (locale:string) => locale.startsWith('en') ? en : zh
