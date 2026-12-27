const zh = {
  heading: '游戏练习场', intro: '每局三题，答完查看结果。本机练习积分不影响正式等级。',
  modes: { SENTENCE_TRAIN: '拼句小火车', WORD_MATCH: '单词消消乐', WORD_DEFENSE: '单词保卫战', WORD_PUZZLE: '拼图解谜' },
  rules: {
    SENTENCE_TRAIN: '按句子顺序选择车厢，再点一次可以取下。',
    WORD_MATCH: '先点一个英文词，再选它的中文释义。配对后可以重新选择。',
    WORD_DEFENSE: '看释义选单词，每题限时 20 秒。',
    WORD_PUZZLE: '根据释义依次选字母，拼出单词。',
  },
  menu: '选择玩法', loading: '正在读取本局进度…', sending: '正在提交…', undo: '撤回一步', reset: '清空选择',
  apply: '提交答案', pause: '暂停', resume: '继续本局', paused: '已暂停', pauseNote: '累计暂停上限为两分钟。',
  leave: '结束本局', abandon: '放弃本局（不计分）', confirm: '结束后无法继续这局，也不会获得积分。', cancel: '继续保留', quit: '确认结束',
  read: '刷新进度', retry: '重试', next: '下一题', finish: '查看本局结果', replay: '再玩一局',
  sentence: '在这里拼出句子', puzzle: '在这里拼出单词', select: '选择', paired: '已配对', pairing: '选中',
  chosen: '你的答案', remaining: '剩余', seconds: '秒', timeout: '时间已到，选一项提交后查看解析。',
  passed: '本局通过', tryAgain: '再练一局', correct: '答对了', missed: '再想一想', late: '本题超时',
  reference: '参考答案', accuracy: '答对', total: '本局得分', xp: '练习经验', question: '进度', empty: '选择一种玩法开始练习。',
  menuLink: '换个玩法', back: '回到学习', dialog: '确认操作', play: '开始', hint: '词义提示', context: '课文背景',
  errors: {
    rate: '操作太频繁，请稍后重试。',
    session: '登录已过期，请重新登录。', denied: '当前账号没有练习权限。', stale: '其他设备已更新本局，请刷新进度。',
    unavailable: '本机游戏服务尚未开启。', invalid: '无法确认这次操作，请刷新进度。', failure: '暂时无法确认结果，请重试。',
  },
}

const en: typeof zh = {
  heading: 'Practice games', intro: 'Three challenges per round. Local practice XP does not affect your official level.',
  modes: { SENTENCE_TRAIN: 'Sentence train', WORD_MATCH: 'Word match', WORD_DEFENSE: 'Word defense', WORD_PUZZLE: 'Word puzzle' },
  rules: {
    SENTENCE_TRAIN: 'Pick carriages in sentence order. Select one again to remove it.',
    WORD_MATCH: 'Select an English word and its Chinese meaning. You can change a pair.',
    WORD_DEFENSE: 'Choose the word that matches the meaning. You have 20 seconds.',
    WORD_PUZZLE: 'Pick letters in order to spell the word that matches the meaning.',
  },
  menu: 'Choose a game', loading: 'Loading your round…', sending: 'Saving…', undo: 'Undo', reset: 'Clear choices',
  apply: 'Submit answer', pause: 'Pause', resume: 'Resume', paused: 'Paused', pauseNote: 'Total pause time is limited to two minutes.',
  leave: 'End round', abandon: 'End without XP', confirm: 'Ending this round discards your progress and gives no XP.', cancel: 'Keep round', quit: 'End now',
  read: 'Refresh', retry: 'Retry', next: 'Next question', finish: 'See results', replay: 'Play again',
  sentence: 'Build a sentence here', puzzle: 'Spell the word here', select: 'Select', paired: 'Matched', pairing: 'Selected',
  chosen: 'Your answer', remaining: 'Remaining', seconds: 's', timeout: 'Time is up. Submit a choice to see the explanation.',
  passed: 'Round passed', tryAgain: 'Try another round', correct: 'Correct', missed: 'Try this again', late: 'Out of time',
  reference: 'Reference answer', accuracy: 'Correct', total: 'Round score', xp: 'Practice XP', question: 'Progress', empty: 'Choose a game to begin.',
  menuLink: 'Choose another', back: 'Back to learning', dialog: 'Confirm', play: 'Start', hint: 'Meaning', context: 'Reading context',
  errors: {
    rate: 'Too many requests. Please retry later.',
    session: 'Session expired. Sign in again.', denied: 'You do not have permission to play.', stale: 'Another device updated this round. Refresh to continue.',
    unavailable: 'The local game service is unavailable.', invalid: 'Unable to confirm the action. Refresh your round.', failure: 'Result not confirmed. Retry the request.',
  },
}

export const localGameCopy = (locale: string) => locale.startsWith('en') ? en : zh

const growthZh = {
  todayTasks:'今日挑战', startTask:'去挑战', reached:'已完成', unearned:'未获得', earned:'已获得',
  rotates:'北京时间零点换新，周一开始新的一周。', weeklyGoal:'本周通关目标',
  taskRule:'通关三项各一次。每天每种玩法仅首次通关计入，冲销后当天不再计入。',
  progressNote:'成就按有效通关记录计算，挑战和成就不额外发放经验。',
  revokedToday:'已冲销，明天可再计入',
  badgeRules:{FIRST:'首次通关任意玩法',ALL_FOUR:'累计通关四种玩法',THREE_DAYS:'连续三天通关'},
  coursePoints:'课程学习经验',courseStreak:'连续学习',courseNote:'只统计已入账的课程奖励，与游戏积分分开。',
  title: '我的练习空间', level: '等级', xp: '经验', days: (value:number) => value + ' 天', streak: '连续', best: '最长连续',
  daily: '今日通关', weekly: '本周练习', active: '本周已通关天数', goal: '每周目标为三天，每天每种玩法首次通关获得经验。',
  achievements: '成就', badges: { FIRST:'首次通关', ALL_FOUR:'四项全能', THREE_DAYS:'连续三天' },
  outfit: '衣柜', outfits: { STARTER:'初学者', RANGER:'星际旅人', PILOT:'领航员' },
  room: '空间', rooms: { DESK:'书桌', GARDEN:'花园', ORBIT:'星轨' },
  selected: '使用中', available: '换上', required: '解锁需', board: '匿名周榜', join: '加入周榜', leave: '退出周榜',
  privacy: '自愿加入，仅显示随机代号和本周练习经验。周一重新选择，退出后不再上榜。',
  self: '我', ledger: '近期奖励', empty: '通关一局后，这里会显示获得的经验。', undo: '冲销本笔',
  reversed: '已冲销', reverseRule: '冲销会扣回练习经验并重新计算成就、装扮和排名。当天不能再领同项奖励。',
  update: '正在更新…', onBoard: '本周已加入', closed: '未加入', complete: '已达成',
}
const growthEn: typeof growthZh = {
  todayTasks:'Daily challenges', startTask:'Play', reached:'Complete', unearned:'Not earned', earned:'Earned',
  rotates:'Daily reset at midnight Beijing time. Weeks start on Monday.', weeklyGoal:'Weekly goal',
  taskRule:'Clear each of the three games once. Only the first win per game counts each day. Reversed wins cannot be earned again that day.',
  progressNote:'Achievements use credited wins. Challenges and achievements award no extra XP.',
  revokedToday:'Reversed. Eligible again tomorrow.',
  badgeRules:{FIRST:'Win any game once',ALL_FOUR:'Win all four game types',THREE_DAYS:'Win on three consecutive days'},
  coursePoints:'Course XP',courseStreak:'Study streak',courseNote:'Only settled course rewards are counted here. Game scores are separate.',
  title: 'My practice space', level: 'Level', xp: 'XP', days: value => value + (value === 1 ? ' day' : ' days'), streak: 'Streak', best: 'Longest streak',
  daily: 'Cleared today', weekly:'This week', active:'Days played', goal: 'Aim for three days a week. Your first win in each game each day earns XP.',
  achievements: 'Achievements', badges: { FIRST:'First win', ALL_FOUR:'All four games', THREE_DAYS:'Three days in a row' },
  outfit: 'Wardrobe', outfits: { STARTER:'Starter', RANGER:'Star traveller', PILOT:'Pilot' },
  room: 'Space', rooms: { DESK:'Study desk', GARDEN:'Garden', ORBIT:'Orbit' },
  selected: 'In use', available: 'Use', required: 'Requires', board: 'Anonymous weekly ranking', join:'Join this week', leave:'Leave ranking',
  privacy: 'Only your random alias and weekly practice XP are shown. Membership resets on Monday. Leave to hide your entry.',
  self:'Me', ledger:'Recent awards', empty:'Finish a game to see your practice rewards.', undo:'Reverse award',
  reversed:'Reversed', reverseRule:'Reversing XP recalculates achievements, items and ranking. The same award cannot be earned again today.',
  update:'Updating…', onBoard:'Participating', closed:'Not participating', complete:'Complete',
}
export const localGrowthCopy = (locale:string) => locale.startsWith('en') ? growthEn : growthZh

const roomZh = {
  title:'星光自习室', open:'开放本机自习室', privacy:'仅显示座位状态和预设互动。没有聊天或录音，关闭页面后座位将在 90 秒内释放。',
  prompt:'选择一个空位开始自习。', occupied:'有人', free:'空位', own:'我的', seat:'号座', leave:'离座并结束计时',
  start:'开始专注', minutes:'分钟', running:'专注中', paused:'已暂停', pause:'暂停', resume:'继续', finish:'结束计时',
  finished:'本次有效专注', focusNote:'暂停不计时。剩余时间由服务端核对，离座前先结束计时可保留本次有效时长。',
  signal:'预设互动', target:'发送给', all:'全室', self:'我', peer:'同学', directed:'定向', hint:'点击有人入座的位置，可单独向该座位发送。',
  expired:'对方座位已变化，请重新选择接收范围。', quiet:'暂时没有新互动。', refresh:'刷新', syncing:'正在同步…',
  actions:{ CHEER_UP:'加油', STUDY_TOGETHER:'一起学习', CONGRATS:'祝贺你', TRY_AGAIN:'再试一次', TONIGHT_20_MIN:'今晚学 20 分钟' },
}
const roomEn:typeof roomZh = {
  title:'Starlight study room', open:'Open local room', privacy:'Only seat status and preset messages are visible. No chat or recording. Seats expire within 90 seconds of closing the page.',
  prompt:'Choose a free seat to start.', occupied:'Taken', free:'Free', own:'Yours', seat:'seat', leave:'Leave and end timer',
  start:'Focus', minutes:'min', running:'Focusing', paused:'Paused', pause:'Pause', resume:'Resume', finish:'Finish timer',
  finished:'Focus time', focusNote:'Pauses are excluded. Time is checked by the server. Finish before leaving to keep the recorded duration.',
  signal:'Preset messages', target:'Send to', all:'Everyone', self:'Me', peer:'Study partner', directed:'Direct', hint:'Select an occupied seat to send directly to that seat.',
  expired:'This seat has changed. Select the recipient again.', quiet:'No recent messages.', refresh:'Refresh', syncing:'Syncing…',
  actions:{ CHEER_UP:'Keep going', STUDY_TOGETHER:'Study together', CONGRATS:'Well done', TRY_AGAIN:'Try again', TONIGHT_20_MIN:'20 minutes tonight' },
}
export const localRoomCopy = (locale:string) => locale.startsWith('en') ? roomEn : roomZh
