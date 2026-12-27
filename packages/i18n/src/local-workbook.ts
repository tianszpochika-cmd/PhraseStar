const zh={
  offer:'此课有未完成练习，可从上次进度继续。选择从头开始会保留已有成绩。',restart:'从头开始',
  pendingLesson:'已恢复上次练习。请先完成或主动结束，再选择其他课时。',
  shelf:'分级练习册',library:'返回分章阅读',title:'语法与阅读',lessons:'课',
  scope:'每课先练三道语法题，再读短文。逐题作答后可看讲解，错题记入错题本。此处练习不抵扣今日任务。',
  start:'开始练习',back:'返回练习册',leave:'仅清除本标签页的续读引用，未提交的选择会丢失。已提交的成绩和错题仍保留在账号中。',discard:'清除本页续读引用',later:'已收到答题回执，讲解暂时无法读取。可稍后重试，或继续下一题。',retryNote:'重新读取讲解',cancel:'取消',refresh:'刷新书架',retry:'重新核对',resume:'继续上次练习',
  intro:'已提交的答案可在本标签页刷新后恢复，未提交的选项需重新选择。',
  unavailable:'暂时无法核对练习，请重试。',changed:'课时或版本已变化，请刷新书架。',withdrawn:'这节课已下架或暂不可练。',
  denied:'此账号暂时无法使用练习册。',unsupported:'这节课尚未提供可练的题目。',empty:'这个级别暂时没有已发布的练习。',
  loading:'正在核对课程与学习权限…',grammar:'语法',reading:'阅读',question:'题',answered:'已答',
  previous:'上一题',next:'下一题',submit:'提交并查看讲解',correct:'正确',wrong:'需订正',score:'答对',
  chosen:'你的选择',answer:'参考答案',why:'讲解',noNote:'本题暂未提供讲解。',
  finish:'完成练习',saved:'成绩已记录'
}
const en:typeof zh={
  offer:'You have unfinished work in this lesson. Continue where you left off or start again. Your recorded results will be kept.',restart:'Start again',
  pendingLesson:'Your previous lesson has resumed. Finish or leave it before starting another lesson.',
  shelf:'Graded workbooks',library:'Back to chapter reader',title:'Grammar and reading',lessons:'lessons',
  scope:'Each lesson starts with three grammar questions and a passage. Review explanations after submission. Incorrect answers go to your mistakes. Daily tasks remain separate.',
  start:'Start practice',back:'Back to workbooks',leave:'Clear resume references in this tab? Unsubmitted choices will be lost. Results and mistakes remain in your account.',discard:'Clear resume references',later:'Answer received. The explanation is unavailable. Retry later or continue to the next question.',retryNote:'Retry explanation',cancel:'Cancel',refresh:'Refresh books',retry:'Check again',resume:'Resume practice',
  intro:'Refreshing this tab restores submitted answers. Select an unsent choice again.',
  unavailable:'Unable to check this practice. Please try again.',changed:'The lesson or edition has changed. Refresh your books.',withdrawn:'This lesson is no longer available.',
  denied:'Workbooks are unavailable for this account.',unsupported:'Practice is unavailable for this lesson.',empty:'There are no published lessons at this level.',
  loading:'Checking access to course material…',grammar:'Grammar',reading:'Reading',question:'Question',answered:'Answered',
  previous:'Previous',next:'Next',submit:'Submit and review',correct:'Correct',wrong:'Needs review',score:'Correct',
  chosen:'Your choice',answer:'Answer',why:'Explanation',noNote:'No explanation is available for this question.',
  finish:'Finish practice',saved:'Results recorded'
}
export const workbookCopy=(locale:string)=>locale.startsWith('en')?en:zh
