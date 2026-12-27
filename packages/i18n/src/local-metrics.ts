const zh = {
  heading:'本机练习趋势', description:'仅统计标记为本地试学的今日练习，按北京时间归日。加速演练可能产生未来日期。',
  recent:'近 14 日', sample:'90 天演练', reload:'刷新', load:'正在读取匿名汇总…', empty:'所选日期没有本机练习记录。',
  denied:'当前账号没有运营分析权限。', login:'登录已过期，请重新登录。', error:'运营数据暂时无法读取，请稍后重试。',
  day:'学习日', basis:'状态', closed:'已过完', partial:'当天未结束', simulated:'模拟未来日',
  active:'活跃人数', opened:'开题数', completed:'同日完成', rate:'开题完成率', time:'有效时长', timed:'计时人数', unit:'秒',
  explanation:'完成率以当天已开启的练习为分母。活跃按完成练习或有有效时长的人数去重。D+1 和 D+7 使用基准日活跃人数计算回访率。',
  missing:'未满日、未到回访观察期、无有效计时或分母为零时，相关指标显示为 —。', snapshot:'统计截止',
}
const en:typeof zh = {
  heading:'Local practice trends', description:'Only marked local practice sessions, grouped by Beijing time. Accelerated tests can include future dates.',
  recent:'Last 14 days', sample:'90-day simulation', reload:'Refresh', load:'Loading anonymous counts…', empty:'No local practice records in this period.',
  denied:'You do not have analytics access.', login:'Session expired. Sign in again.', error:'Analytics unavailable. Retry later.',
  day:'Study date', basis:'Status', closed:'Closed', partial:'In progress', simulated:'Future simulation',
  active:'Active', opened:'Opened', completed:'Same-day completions', rate:'Completion rate', time:'Study time', timed:'Timed users', unit:'s',
  explanation:'Completion uses opened sessions as its denominator. Active users completed a practice or had verified study time. D+1 and D+7 use the active cohort on the study date.',
  missing:'A dash marks an incomplete day, pending observation, missing timing or zero denominator.', snapshot:'As of',
}
export const localMetricsCopy=(locale:string)=>locale.startsWith('en')?en:zh
