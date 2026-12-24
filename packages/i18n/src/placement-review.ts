/** Finished-placement explanation, shared by the learner web and mobile apps (ADR-0032). */
const zh = {
  title: '逐题讲解',
  lead: '没答对的先展开，其余可以点开看。',
  allRight: '十道题都答对了，点开可以看讲解。',
  loading: '正在读取讲解…',
  unavailable: '讲解暂时读不到，测评结果不受影响。',
  retry: '再试一次',
  right: '答对',
  wrong: '没答对',
  chosen: '你选的',
  answer: '正确答案',
  noChoice: '当时的选择没有记录',
  noExplanation: '这题还没有讲解。',
  saved: '已保存 {count} 题，做完后一起讲解。',
  before: '途中不显示对错，做完后逐题讲解。',
}
export type PlacementReviewText = typeof zh
const en: PlacementReviewText = {
  title: 'Question by question',
  lead: 'Questions you missed are open. Tap any other to see why.',
  allRight: 'You got all ten right. Tap a question to see why.',
  loading: 'Loading explanations…',
  unavailable: 'Explanations cannot be read right now. Your result is not affected.',
  retry: 'Try again',
  right: 'Correct',
  wrong: 'Missed',
  chosen: 'Your answer',
  answer: 'Correct answer',
  noChoice: 'Your choice was not recorded',
  noExplanation: 'This question has no explanation yet.',
  saved: '{count} saved. Everything is explained when you finish.',
  before: 'Answers are not marked along the way. Every question is explained when you finish.',
}
export const placementReviewText = (locale: string): PlacementReviewText => locale.startsWith('en') ? en : zh
