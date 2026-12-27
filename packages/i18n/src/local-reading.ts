const zh = {
  scope:'本机合成教材', title:'分级阅读', history:'最近阅读', catalog:'选一篇文章', pick:'选择难度', words:'词',
  more:'加载更多', older:'查看更早记录', noRecent:'选一篇文章开始阅读，换设备也能接着读。', empty:'这个级别暂时没有可读文章。', back:'返回书目',
  previous:'上一段', next:'下一段', paragraph:'段落', translation:'显示译文', hide:'收起译文', note:'句子拆解', expand:'查看句子拆解', collapse:'收起句子拆解',
  hint:'点英文单词查释义，阅读位置随段落切换保存。', add:'加入生词本', remove:'移出生词本', saved:'已收藏', synced:'位置已同步', off:'尚未收录该词形', close:'关闭释义',
  check:'阅读理解', submit:'提交所选答案', correct:'回答正确', wrong:'再读一下原文', solution:'参考答案', evidence:'回到依据段落', noEvidence:'本题暂未提供原文定位。',
  pending:'答案已提交，暂未取到讲解。', retryReview:'重新读取讲解', smaller:'缩小字号', larger:'放大字号',
  loading:'正在同步…', retry:'重新读取', errors:{auth:'请重新登录后继续阅读。',denied:'当前账号没有阅读权限。',expired:'文章或词条已撤回，请重新读取。',changed:'内容版本或进度已变更，请重新读取后再继续。',network:'暂时无法确认结果，请检查连接后重新读取。',rate:'操作过于频繁，请稍后重试。'}
}
const en:typeof zh = {
  scope:'Synthetic local lessons', title:'Graded reading', history:'Recently read', catalog:'Choose an article', pick:'Choose a level', words:'words',
  more:'Load more', older:'Older entries', noRecent:'Choose an article to begin. You can continue on another device.', empty:'No articles available at this level.', back:'Article list',
  previous:'Previous', next:'Next', paragraph:'Paragraph', translation:'Show translation', hide:'Hide translation', note:'Sentence notes', expand:'Show notes', collapse:'Hide notes',
  hint:'Tap a word to look it up. Changing paragraphs saves your place.', add:'Save word', remove:'Remove word', saved:'Saved', synced:'Position synced', off:'This form is unavailable', close:'Close definition',
  check:'Comprehension', submit:'Submit answer', correct:'Correct', wrong:'Read the passage again', solution:'Answer', evidence:'Find the evidence', noEvidence:'No paragraph link for this question.',
  pending:'Answer submitted. Review is currently unavailable.', retryReview:'Reload review', smaller:'Smaller text', larger:'Larger text',
  loading:'Syncing…', retry:'Refresh', errors:{auth:'Sign in again to continue.',denied:'Reading access denied.',expired:'The article or entry is no longer available. Refresh the list.',changed:'Content or progress changed. Refresh to continue.',network:'Could not verify the result. Check your connection and refresh.',rate:'Too many requests. Please wait and try again.'}
}
export const readingCopy = (locale:string) => locale.startsWith('en') ? en : zh
