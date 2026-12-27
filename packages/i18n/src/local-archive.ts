const zh = {
  thisMonth:'本月学习', READY:'统计已更新', PARTIAL:'部分学习记录待核实', EMPTY:'本月还没有练习', NEVER_STUDIED:'还没有练习记录', GENERATING:'正在汇总记录',
  title:'历史日报', open:'核对学习记录', help:'选择已经结束的北京时间学习日。封存保留当日数据，有新增学习证据时可另存更正版。',
  before:'前一天', after:'后一天', previous:'上一版', latest:'最新版', check:'查看', seal:'封存当天', correct:'核实更正',
  status:'封存版本', fresh:'新学', reviews:'复习', accuracy:'正确率', duration:'有效时长', seconds:'秒', noTime:'未记录',
  idle:'选择日期查看已封存的报告。', loading:'正在核对…', empty:'当天还没有封存记录。', retry:'重试',
  denied:'当前账号没有访问权限。', login:'请重新登录。', error:'未能核实当日完整记录，请稍后再试。', invalid:'请选择已结束的学习日。',
  conflict:'没有新证据，或版本已经更新。请重新读取最新版。', month:'本月有效时长', monthInfo:'按北京时间合并多设备重叠记录。',
}
const en:typeof zh = {
  thisMonth:'This month', READY:'Up to date', PARTIAL:'Some records are incomplete', EMPTY:'No practice this month', NEVER_STUDIED:'No practice recorded', GENERATING:'Preparing summary',
  title:'Past reports', open:'Check records', help:'Choose a closed day in Beijing time. Sealing preserves that day. New evidence allows a corrected version.',
  before:'Previous day', after:'Next day', previous:'Previous version', latest:'Latest', check:'View', seal:'Seal day', correct:'Check for changes',
  status:'Sealed version', fresh:'New items', reviews:'Reviews', accuracy:'Accuracy', duration:'Study time', seconds:'s', noTime:'Not recorded',
  idle:'Choose a day to see its archived report.', loading:'Checking…', empty:'There is no sealed report for this date.', retry:'Retry',
  denied:'Your account does not have permission.',login:'Please sign in again.',error:'The full record could not be verified. Try again later.',invalid:'Choose a day that has ended.',
  conflict:'No new evidence, or the version has changed. Reload the latest version.', month:'Study time this month', monthInfo:'Overlapping device activity is counted once in Beijing time.',
}
export const archiveText=(locale:string)=>locale.startsWith('zh')?zh:en
