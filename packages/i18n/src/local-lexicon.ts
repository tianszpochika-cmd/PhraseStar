const zh={
  synthetic:'播放本机合成发音',audioFailure:'本机音频暂不可用，请稍后重试。',stop:'停止播放',
  title:'分级词典',scope:'本机试学',saved:'已加入生词本',mastered:'已掌握',notebook:'生词本',search:'查词',
  hint:'输入英文单词或词首',all:'全部级别',loading:'正在读取词条…',empty:'没有找到匹配的词条。',count:'个词条',
  blank:'本页没有可用的试学词条。查词时可加入生词本。',prev:'上一页',next:'下一页',return:'返回列表',
  show:'揭晓释义',add:'加入生词本',remove:'移出生词本',pair:'常用搭配',forms:'词形变化',derivations:'派生词',
  synonyms:'近义词',confusables:'易混辨析',recall:'先回想这个词的含义，再揭晓释义。自测不改变复习日期。',
  pronounce:'本机示范发音',missing:'没有可用的本机英语语音，可继续阅读。',speaking:'正在朗读',spoken:'朗读结束',
  unavailable:'当前试学版本不可用，请返回目录。',denied:'当前账号无权查看，请确认登录状态和学习资格。',
  invalid:'请输入英文单词或短语。',changed:'词库或收藏已更新，请重新读取。',network:'暂时无法核对记录，请重试。',retry:'重试',collapse:'收起词典',
}
const en:typeof zh={
  synthetic:'Play synthetic example',audioFailure:'Local audio is unavailable. Please try again later.',stop:'Stop playback',
  title:'Graded dictionary',scope:'Local trial',saved:'In notebook',mastered:'Mastered',notebook:'Notebook',search:'Search',
  hint:'Enter an English word or prefix',all:'All levels',loading:'Loading words…',empty:'No matching entries.',count:'entries',
  blank:'No trial words on this page. Add one from search.',prev:'Previous',next:'Next',return:'Back to results',
  show:'Reveal meaning',add:'Add to notebook',remove:'Remove from notebook',pair:'Collocations',forms:'Word forms',derivations:'Word family',
  synonyms:'Synonyms',confusables:'Common mix-ups',recall:'Recall the meaning before you reveal it. This self-check does not change the next review date.',
  pronounce:'Hear device voice',missing:'No local English voice is available. You can still read the examples.',speaking:'Playing',spoken:'Playback complete',
  unavailable:'This trial version is unavailable. Return to the catalog.',denied:'Access denied. Check your sign-in and learning eligibility.',
  invalid:'Enter an English word or phrase.',changed:'The word list changed. Reload to continue.',network:'Could not confirm the result. Please retry.',retry:'Retry',collapse:'Close dictionary',
}
export const lexiconCopy=(locale:string)=>locale.startsWith('en')?en:zh
