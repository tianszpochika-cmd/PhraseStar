const zh={
  title:'语法专项', note:'本机合成练习 · 单独记录进度，不改变定级或每日任务。', loading:'正在读取练习…', empty:'暂无可用练习。',
  retry:'重试', refresh:'刷新进度', submit:'提交答案', finish:'返回知识点', leave:'退出本题', repair:'再练一题', practice:'开始练习',
  wrong:'再看看这条规则', correct:'答对了', reference:'参考答案', reason:'解析', label:'错误类型', answer:'输入英文答案',
  tip:'只输入题目要求的部分。允许大小写和末尾句号的差异。', instruction:'依次点选词块组成句子。再次点选可移回。', reset:'重新排列',
  resume:'继续上一题', weak:'薄弱点', history:'练习记录', due:'可以复习', later:'下次复习', done:'强化完成', result:'答对 / 已答', open:'去练习',
  none:'暂无专项作答记录。', noErrors:'暂无需要强化的专项错题。', saved:'已记录', summary:'仅展示各知识点最近一次结果，未完成的题目在练习中继续。',
  kind:{CHOICE:'单项选择',FILL_BLANK:'填空',ERROR_CORRECTION:'改错',TRANSFORM:'句型转换',REORDER:'句子重组',DISTINCTION:'语法辨析'},
  category:{AGREEMENT:'数与一致',VERB_FORM:'动词形式',WORD_ORDER:'语序',TENSE_ASPECT:'时态与体',MEANING:'语义辨析',STRUCTURE:'句法结构'},
  stage:{NONE:'',IMMEDIATE:'即时强化',NEXT_DAY:'次日复习',WEEK:'一周复习',COMPLETED:'已完成强化'},
  errors:{auth:'请重新登录。',denied:'当前账号没有权限。',withdrawn:'当前材料不可用，请刷新。',changed:'进度或题目版本已变化，请刷新后继续。',invalid:'请按题目要求输入英文，勿填写个人信息。',rate:'操作过于频繁，请稍后重试。',network:'尚未确认保存结果。请恢复连接后重试。'}
}
const en:typeof zh={
  title:'Grammar practice',note:'Synthetic local exercises. Tracked separately from placement and daily tasks.',loading:'Loading exercises…',empty:'No exercises available.',
  retry:'Retry',refresh:'Refresh progress',submit:'Submit answer',finish:'Back to topics',leave:'Leave exercise',repair:'Try a different example',practice:'Start',
  wrong:'Review this rule',correct:'Correct',reference:'Model answer',reason:'Explanation',label:'Error type',answer:'Enter your answer in English',
  tip:'Enter just the requested text. Capitalization and a final period are optional.',instruction:'Select chunks in order. Select one again to remove it.',reset:'Reset order',
  resume:'Continue exercise',weak:'Weak points',history:'Practice record',due:'Due now',later:'Review on',done:'Reinforced',result:'Correct / answered',open:'Go to practice',
  none:'No grammar attempts yet.',noErrors:'No grammar mistakes need review.',saved:'Saved',summary:'Latest result per topic. Return to practice for an unfinished question.',
  kind:{CHOICE:'Multiple choice',FILL_BLANK:'Fill the gap',ERROR_CORRECTION:'Correct the error',TRANSFORM:'Rewrite',REORDER:'Build a sentence',DISTINCTION:'Meaning in context'},
  category:{AGREEMENT:'Agreement',VERB_FORM:'Verb form',WORD_ORDER:'Word order',TENSE_ASPECT:'Tense and aspect',MEANING:'Meaning',STRUCTURE:'Structure'},
  stage:{NONE:'',IMMEDIATE:'Immediate review',NEXT_DAY:'Next-day review',WEEK:'One-week review',COMPLETED:'Reinforced'},
  errors:{auth:'Sign in again.',denied:'Access denied.',withdrawn:'This material is unavailable. Refresh to continue.',changed:'Progress or material changed. Refresh before continuing.',invalid:'Use the requested English format. Do not enter personal details.',rate:'Too many requests. Retry later.',network:'Save status unknown. Retry when connected.'}
}
export const grammarCopy=(locale:string)=>locale.startsWith('en')?en:zh
