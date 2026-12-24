/**
 * Features left out of the first release (ADR-0032, requirements/mvp-scope.md).
 * Both learner clients read this one list. To open a feature, remove it from CLOSED.
 * The mobile listening, speaking and writing pages are fixed closed pages and must be changed too.
 * Keep this file free of imports so Node tests can load it directly.
 */
export type HeldFeature = 'listening' | 'speaking' | 'writing' | 'growth' | 'games' | 'rooms' | 'avatar' | 'membership'
const CLOSED: readonly HeldFeature[] = ['listening', 'speaking', 'writing', 'growth', 'games', 'rooms', 'avatar', 'membership']
export const isHeldBack = (feature: HeldFeature): boolean => CLOSED.includes(feature)
export const asHeldFeature = (value: unknown): HeldFeature | null => CLOSED.find((feature) => feature === value) ?? null

type Notice = { title: string; reason: string }
export type FirstReleaseText = {
  badge: string
  freeBadge: string
  alternatives: string
  back: string
  later: string
  growthRows: Record<'daily' | 'weekly' | 'mistakes', Notice>
  features: Record<HeldFeature, Notice & { name: string }>
}
const zh: FirstReleaseText = {
  badge: '暂未开放',
  freeBadge: '免费使用',
  alternatives: '现在可以学这些',
  back: '回到今日任务',
  later: '之后会开放',
  growthRows: {
    daily: { title: '今天的学习', reason: '今天学了什么、复习了什么' },
    weekly: { title: '这周的学习', reason: '一周的练习和变化' },
    mistakes: { title: '错题本', reason: '回顾做过的错题，换一句再练' },
  },
  features: {
    listening: { name: '听力练习', title: '听力练习还没开放', reason: '听力素材还在准备。开放后可以分段听、循环听，再写下听到的内容。' },
    speaking: { name: '跟读练习', title: '跟读练习还没开放', reason: '开放后可以跟着示范读，录下自己的声音回听对比。不提供 AI 评分。' },
    writing: { name: '写作练习', title: '写作练习还没开放', reason: '开放后可以做翻译和仿写，再对照参考答案。不提供 AI 批改。' },
    growth: { name: '学习世界', title: '学习世界还没开放', reason: '成长地图、学习游戏、自习室和角色会在之后推出。学过的内容可以在学习报告里看。' },
    games: { name: '学习游戏', title: '学习游戏还没开放', reason: '第一个游戏会是拼句小火车。现在可以先用语法练习来练句子。' },
    rooms: { name: '自习室', title: '自习室还没开放', reason: '开放后可以和其他学习者一起专注一段时间。' },
    avatar: { name: '我的形象', title: '我的形象还没开放', reason: '角色和衣柜会在之后推出，不影响现在的学习。' },
    membership: { name: '学习权益', title: '现在是免费版', reason: '已开放的课程和练习都可以免费使用。会员购买和激活码兑换还没开放。' },
  },
}
const en: FirstReleaseText = {
  badge: 'Not open yet',
  freeBadge: 'Free',
  alternatives: 'Open now',
  back: "Back to today's tasks",
  later: 'Coming later',
  growthRows: {
    daily: { title: 'Today', reason: 'What you learned and reviewed today' },
    weekly: { title: 'This week', reason: 'A week of practice and what changed' },
    mistakes: { title: 'Mistakes', reason: 'Go back over a mistake, then try a new sentence' },
  },
  features: {
    listening: { name: 'Listening', title: 'Listening is not open yet', reason: 'We are still preparing the audio. You will be able to listen in segments, loop them and write down what you hear.' },
    speaking: { name: 'Shadowing', title: 'Shadowing is not open yet', reason: 'You will be able to follow a sample, record yourself and compare. There is no AI scoring.' },
    writing: { name: 'Writing', title: 'Writing is not open yet', reason: 'You will be able to translate and imitate, then check a reference answer. There is no AI marking.' },
    growth: { name: 'Your world', title: 'Your world is not open yet', reason: 'The growth map, games, study rooms and avatar come later. Your report shows what you have learned so far.' },
    games: { name: 'Learning games', title: 'Learning games are not open yet', reason: 'Sentence Train will be the first one. For now, practise sentences in Grammar.' },
    rooms: { name: 'Study rooms', title: 'Study rooms are not open yet', reason: 'You will be able to focus alongside other learners.' },
    avatar: { name: 'Your avatar', title: 'Your avatar is not open yet', reason: 'Characters and the wardrobe come later. Your learning is not affected.' },
    membership: { name: 'Learning access', title: 'PhraseStar is free for now', reason: 'Every open course and exercise is free to use. Membership and activation codes are not open yet.' },
  },
}
export const firstReleaseText = (locale: string): FirstReleaseText => locale.startsWith('en') ? en : zh
