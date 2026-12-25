/** The names of the learning features and of the sections they stand in. Every page uses these, so one thing has one name. */
export function subjectsCopy(en: boolean) {
  return en ? {
    coach: 'Notes', course: 'Course', word: 'Words', grammar: 'Grammar', reading: 'Reading', review: 'Word review', mistakes: 'Mistakes', report: 'Report', recall: 'Look back', assessment: 'Assessment',
    learn: 'Learn', lookBack: 'Review', all: 'All',
  } : {
    coach: '讲解', course: '课程', word: '单词', grammar: '语法', reading: '阅读', review: '单词复习', mistakes: '错题本', report: '学习报告', recall: '回看原词', assessment: '水平测评',
    learn: '学习', lookBack: '复习与回顾', all: '全部',
  }
}
