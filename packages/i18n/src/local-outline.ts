const zh = {
  title:'课程编排',lab:'本机合成课程',reader:'分章阅读',chapters:'章节',unit:'课时',order:'章内顺序',heading:'课程名',chapter:'章节名',unitName:'课时标题',goal:'学习目标',needs:'先修课时',move:'调整顺序',
  source:'原课内容、题目、答案及依据段落保持原版本。词法和编排单独存档，不影响今日任务。',
  study:'按章节阅读已发布课时。这里的阅读不会改变今日任务或成绩。',binding:'原课版本',skills:'同技能题组',variants:'同版原题和变式',evidence:'依据段落',words:'词法',grammar:'语法',read:'阅读课文',back:'返回目录',
  active:'当前发布',selected:'查看版本',draft:'原课顺序',latest:'最新版本',version:'版本',refresh:'刷新',retry:'重试原操作',
  upload:'导入编排或候选副本',saveJson:'导出编排 JSON',staged:'已导入本地编辑区。请核对后另存版本。',newer:'有未保存的修改',saved:'已记录版本操作',discard:'放弃未保存的修改？',cancel:'取消',confirm:'确认',
  lexical:'每行一项。词形、派生、搭配、近义各限 6 项，例句限 3 项。',loading:'正在核验课程与授权…',
  optional:'可不选',tooMany:'请减少条目数量。',tooLong:'每条词形、派生、近义限 90 字，搭配限 160 字，例句限 350 字。',duplicate:'请删除重复条目，大小写不同也算重复。',unsafe:'请移除链接、个人信息、标签与控制符。',
  invalid:'请检查文件、标题、词法条目，以及先修课时是否存在并排在当前课之前。',missing:'当前没有可用编排，或原课授权已失效。',
  denied:'当前账号不具备所需权限。',conflict:'版本、题组或课程授权发生变化，请核对后刷新。',unavailable:'暂时无法核对课程，请重试。',
  field:{forms:'词形与用法',derivations:'词族与派生',collocations:'搭配',synonyms:'近义与辨析',examples:'例句'},
  state:{DRAFT:'草稿',SUBMITTED:'待初审',FIRST_APPROVED:'待终审',FINAL_APPROVED:'待发布',REJECTED:'已驳回',PUBLISHED:'已发布',ARCHIVED:'已归档',WITHDRAWN:'已撤回'},
  action:{SAVE:'另存新版本',RESTORE:'恢复为新草稿',SUBMIT:'提交审核',APPROVE_FIRST:'初审通过',APPROVE_FINAL:'终审通过',REJECT:'驳回',PUBLISH:'发布本机编排',WITHDRAW:'撤回编排',ROLLBACK:'回退到此版'},
}
const en:typeof zh = {
  title:'Course outline',lab:'Local synthetic course',reader:'Chapter reader',chapters:'Chapters',unit:'Lesson',order:'Position',heading:'Course name',chapter:'Chapter name',unitName:'Lesson title',goal:'Learning goal',needs:'Prerequisites',move:'Move lesson',
  source:'Original lessons, answers and evidence stay pinned. Outline and vocabulary edits are versioned separately from daily tasks.',
  study:'Read published lessons in order. Reading here does not change daily tasks or scores.',binding:'Source version',skills:'Skill groups',variants:'Original and alternate questions',evidence:'Evidence',words:'Vocabulary',grammar:'Grammar',read:'Read lesson',back:'Back to outline',
  active:'Published',selected:'View edition',draft:'Original order',latest:'Latest edition',version:'Edition',refresh:'Refresh',retry:'Retry request',
  upload:'Import outline or candidate copy',saveJson:'Export outline JSON',staged:'Imported for local review. Check your edits and save a new edition.',newer:'Unsaved changes',saved:'Edition action recorded',discard:'Discard unsaved edits?',cancel:'Cancel',confirm:'Confirm',
  lexical:'One entry per line. Up to six per field and three examples.',loading:'Checking lessons and permissions…',
  optional:'Optional',tooMany:'Remove excess entries.',tooLong:'Use up to 90 characters, 160 for collocations or 350 for examples.',duplicate:'Remove duplicates, including changes in case.',unsafe:'Remove links, personal information, markup and control characters.',
  invalid:'Check the file, titles, vocabulary and prerequisite order. Each prerequisite must refer to an earlier lesson.',missing:'The edition or a source grant is unavailable.',
  denied:'This account does not have the required permission.',conflict:'A version, question group or grant has changed. Check and refresh.',unavailable:'Could not verify the course. Try again.',
  field:{forms:'Forms and usage',derivations:'Word family',collocations:'Collocations',synonyms:'Similar and related words',examples:'Example sentences'},
  state:{DRAFT:'Draft',SUBMITTED:'First review',FIRST_APPROVED:'Final review',FINAL_APPROVED:'Ready to publish',REJECTED:'Rejected',PUBLISHED:'Published',ARCHIVED:'Archived',WITHDRAWN:'Withdrawn'},
  action:{SAVE:'Save new edition',RESTORE:'Restore as draft',SUBMIT:'Submit',APPROVE_FIRST:'Approve first review',APPROVE_FINAL:'Approve final review',REJECT:'Reject',PUBLISH:'Publish locally',WITHDRAW:'Withdraw',ROLLBACK:'Roll back to edition'},
}
export const localOutlineCopy = (locale:string) => locale.startsWith('en') ? en : zh
