export function verifiedPracticeCopy(en: boolean): Record<string, string> {
  return en ? {
    today: 'Today’s practice', vocabulary: 'Graded vocabulary review', repair: 'Practice a related question',
    close: 'Close', loading: 'Opening practice…', retry: 'Retry', submit: 'Submit answer',
    save: 'Save progress', saving: 'Saving…', correct: 'Correct', incorrect: 'Incorrect', score: 'Review score',
    latestScore: 'Latest review score', nextDue: 'Next review',
    todayDone: 'Today’s task is complete.', vocabularyDone: 'Vocabulary review saved.',
    repairDone: 'This correction passed.', retryRequired: 'Answer saved. Try the correction again.',
    todayEmpty: 'This task is no longer available for practice.',
    vocabularyEmpty: 'No published vocabulary review is due.',
    repairEmpty: 'This mistake has no published related question.',
    loadFailed: 'Practice could not be opened. Try again.', writeFailed: 'Progress was not confirmed. Retry to finish saving.',
  } : {
    today: '今日练习', vocabulary: '词汇复习作答', repair: '补救作答',
    close: '关闭', loading: '正在打开题目…', retry: '重试', submit: '提交答案',
    save: '保存学习进度', saving: '正在保存…', correct: '回答正确', incorrect: '回答有误', score: '复习评分',
    latestScore: '最近一次复习评分', nextDue: '下次复习',
    todayDone: '今日任务已完成。', vocabularyDone: '词汇复习已保存。',
    repairDone: '本次补救已通过。', retryRequired: '作答已保存，请再试一次补救。',
    todayEmpty: '这项任务当前无法作答。', vocabularyEmpty: '目前没有到期的可作答词汇。',
    repairEmpty: '当前错题没有已发布的关联补救题。',
    loadFailed: '题目暂未打开，请重试。', writeFailed: '进度尚未确认，请重试保存。',
  }
}
