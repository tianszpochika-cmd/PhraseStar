/** Interface copy only. Lesson content and locale are supplied separately. */
const zh = {
  adult: '成人日常英语　 / 　18 岁及以上', intro: '学英语，', headline: '从这一句开始。',
  invitation: '先试一句周末英语。无需注册，选错了也能重来。', previewPlan: '预览学习计划',
  trial: '聊聊周末　 / 　免注册试学', prompt: '选一个词补全句子', tip: '选后看解析',
  noCredit: '试学不计入学习进度。', explore: '探索课程', nextSample: '换句试试',
  start: '开始学习', again: '再试一次', keep: '继续', close: '关闭', back: '返回',
  correct: '答对了', rethink: '再想想', plan: '每天想学多久？', minutes: '分钟',
  confirmGoal: '注册后仍可调整。成人资格、协议与正式目标将在学习端确认。',
  show: '查看示例', hide: '收起示例', devices: '学习设备', courses: '课程', member: '会员',
  samples: ['词汇记忆','语法结构','听力精练','分级阅读','口语表达','英文写作'],
  captions: ['词卡预览','选词预览','对话文字稿','短文预览','跟读示例','写作示例'],
}
const en: typeof zh = {
  adult:'Everyday English　 / 　Adults 18+',intro:'Learn English,',headline:'one sentence at a time.',
  invitation:'Try a weekend sentence. No sign-up needed. You can try again.',previewPlan:'Preview your plan',
  trial:'Weekend English　 / 　Free trial',prompt:'Choose a word to complete the sentence',tip:'Choose to see why',
  noCredit:'This trial does not count towards your learning progress.',explore:'Explore courses',nextSample:'Try another sentence',
  start:'Start learning',again:'Try again',keep:'Continue',close:'Close',back:'Back',correct:'Correct',rethink:'Try again',
  plan:'How long would you like to study each day?',minutes:'min',confirmGoal:'Adjust later. Confirm adult eligibility, consent and your goal in the learning app.',
  show:'View sample',hide:'Hide sample',devices:'Devices',courses:'Courses',member:'Plans',
  samples:['Vocabulary','Grammar','Listening','Reading','Speaking','Writing'],
  captions:['Flashcard','Word choice','Transcript','Short story','Read aloud','Sample essay'],
}
export const r5Text = (locale: string) => locale.startsWith('en') ? en : zh
export const trialCopy = (locale: string) => locale.startsWith('en') ? {
  extra:'Singing together　 / 　Free trial', extraIntro:'Try applying the rule to a second sentence.',
  clues:['I like reading at the weekend.', 'They like singing together.'],
  feedback:['After enjoy, use the -ing form.', 'Yes. Use a verb ending in -ing after enjoy.', 'Leave out “to” and use the -ing form.'],
  courseSamples:['lunch · Mina takes a walk after lunch.', 'She ___ to school.', 'A: What time is lunch? B: At noon.', 'The park is quiet. Mina takes a short walk.', 'How was your weekend?', 'I like reading because it helps me relax.'],
  notes:['Lunch is a midday meal.', 'She goes to school. Use goes with she in the present simple.', '“At noon” means at twelve in the afternoon.', 'Mina takes a short walk in a quiet park.', 'Emphasize “weekend” and try saying the question aloud.', 'Use because to introduce your reason.'],
  choose:'Use this plan', overview:'A possible day', activities:['Vocabulary','Grammar','Reading'], edit:'Change duration', more:'Explore a full practice example',
} : {
  extra:'一起唱歌　 / 　免注册试学',extraIntro:'第二句，试着把刚才的用法再用一次。',
  clues:['我喜欢在周末阅读。','他们喜欢一起唱歌。'],
  feedback:['enjoy 后面接动名词，试试加上 -ing。','选对了！enjoy 后接动词的 -ing 形式。','enjoy 后面不用 to，试试动名词。'],
  courseSamples:['lunch · Mina takes a walk after lunch.', 'She ___ to school.', 'A: What time is lunch? B: At noon.', 'The park is quiet. Mina takes a short walk.', 'How was your weekend?', 'I like reading because it helps me relax.'],
  notes:['lunch 是午餐。Mina 在午餐后散步。', 'She goes to school. 一般现在时中，主语 she 后用 goes。', 'At noon 表示在中午十二点。', '公园很安静。Mina 散了一小会儿步。', '把重音放在 weekend，试着读出这句问候。', '用 because 引出喜欢阅读的理由。'],
  choose:'按此计划继续',overview:'一天的练习示例',activities:['词汇记忆','语法复习','短文阅读'],edit:'修改时长',more:'查看完整练习示例',
}

const journey = {
  brand:'语学星', today:'今日安排', first:'从一个词开始', start:'先学一个词', grammar:'语法复习',
  reading:'分级阅读', recap:'回看每道题', plan:'学习计划', progress:'今天的进度', next:'下一题', previous:'上一题',
  overview:'回到今天', submit:'提交答案', submitting:'正在确认结果…', prompt:'选一个答案', switch:'换一个试试',
  retry:'再练这题', saved:'本题已记录。', repeat:'这是加练，首次结果不变。', right:'答对了', wrong:'再看看这句话',
  retryLater:'暂离', resume:'继续作答', pauseTitle:'先歇一会儿？', pauseText:'选择和提示保留在当前学习会话中。返回后可以继续。',
  hint:'看提示', hideHint:'收起提示', clue:'先找句子的主语，再根据时间和主语选择合适的词形。',
  wordHint:'结合例句辨认词义，选错可以再试。', readHint:'回到原文，找出能说明答案的那一句。',
  pending:'结果还没确认', network:'网络或服务暂时不可用。保留了你的选择，可重试核对同一次提交。',
  denied:'当前账号暂时不能使用这项内容，请检查学习资格和权限。', closed:'内容或题目版本已变更，请重新读取后再继续。',
  confirm:'核对结果', refresh:'重新读取', unavailable:'暂时没有已发布并可练习的题目。', load:'正在读取课程…',
  book:'阅读短文', translation:'显示译文', original:'隐藏译文', larger:'大字号', normal:'标准字号',
  meaning:'对照释义', nextBlock:'下一段', prevBlock:'上一段', quiz:'检查理解', proof:'回看原文',
  correct:'首次答对', answered:'已答', complete:'已读完', readAgain:'继续阅读', step:'第', of:'段',
  done:'查看复盘', report:'学习报告与分享', revisit:'回到复盘', mark:'看过原文后再选，错误不会作为网络异常处理。',
  reviewing:'逐题回练', tasks:'今日任务', drill:'开始练习', firstTag:'新学词汇', leave:'回到学习首页',
  noTime:'时长未记录', courses:'课程', page:'学习', inspect:'翻开词卡', fold:'收起词卡', progressNote:'本轮首次作答统计，正式进度以今日任务为准。',
  preview:'分享前预览', revokeTitle:'撤销这个分享？', revokeText:'确认后，访客将无法通过原链接打开这份报告。',
  cancel:'取消', revoke:'确认撤销', copy:'复制链接', copied:'链接已复制', copyError:'复制失败，请手动复制链接。',
}
const journeyEn: typeof journey = {
  brand:'PhraseStar',today:'Today',first:'Start with one word',start:'Learn a word',grammar:'Grammar review',reading:'Graded reading',
  recap:'Review each answer',plan:'Plan',progress:'Today’s progress',next:'Next',previous:'Previous',overview:'Back to today',
  submit:'Submit answer',submitting:'Checking…',prompt:'Choose one answer',switch:'Try another choice',retry:'Practise again',
  saved:'Answer recorded.',repeat:'Extra practice. Your first result stays the same.',right:'Correct',wrong:'Take another look',
  retryLater:'Pause',resume:'Continue',pauseTitle:'Take a break?',pauseText:'Your choice and hint are kept for this session.',
  hint:'Hint',hideHint:'Hide hint',clue:'Find the subject and time. Which form fits?',
  wordHint:'Use the example to work out the meaning. You can try again.',readHint:'Look for evidence in the passage.',
  pending:'Result not confirmed',network:'The service is temporarily unavailable. Your choice is kept. Retry the same submission.',
  denied:'This account cannot access this content. Check your eligibility and permissions.',closed:'Content has changed. Reload before continuing.',
  confirm:'Check result',refresh:'Reload',unavailable:'No published questions are available yet.',load:'Loading lessons…',
  book:'Read a story',translation:'Show translation',original:'Hide translation',larger:'Larger text',normal:'Normal text',
  meaning:'Compare meanings',nextBlock:'Next paragraph',prevBlock:'Previous paragraph',quiz:'Check understanding',proof:'View passage',
  correct:'Correct on first try',answered:'Answered',complete:'Read',readAgain:'Continue reading',step:'Paragraph',of:'',
  done:'See recap',report:'Reports and sharing',revisit:'Back to recap',mark:'Check the passage, then try again.',
  reviewing:'Practise one question',tasks:'Today’s tasks',drill:'Start practice',firstTag:'Vocabulary',leave:'Back to home',
  noTime:'Time unavailable',courses:'Courses',page:'Learn',inspect:'Reveal',fold:'Hide',progressNote:'This round shows first attempts. See today’s tasks for official progress.',
  preview:'Preview before sharing',revokeTitle:'Revoke this link?',revokeText:'Visitors will no longer be able to open this report using the link.',
  cancel:'Cancel',revoke:'Confirm revocation',copy:'Copy link',copied:'Link copied',copyError:'Copy the link manually.',
}
export const journeyText = (locale: string) => locale.startsWith('en') ? journeyEn : journey

const consoleZh = {
  ARCHIVED:'已归档', REJECTED:'已退回', ROLLBACK_PENDING:'回滚处理中', CONFLICT:'版本冲突',
  loginInvalid: '账号或密码不正确。', loginLocked: '账号已锁定，请稍后再试，或联系平台管理员。', loginLimited: '尝试次数过多，请稍后再试。', loginNoAccess: '这个账号没有后台权限，请联系平台管理员。', loginUnavailable: '登录服务暂时连不上，请稍后重试。',
  guide:'操作指引',roles:'我的角色与权限',howTo:'从工作台选择你能处理的稿件，先核对预览和版本。双审通过后可确认发布，也可为已批准的内容设置时间。排期不等于上架。',howRecovery:'遇到网络中断，先用原申请单号查询。独立复核由另一人完成。',title:'教研与运营工作台', description:'内容审核、发布与质量管理', login:'登录管理后台', access:'请使用分配给你的工作账号。', help:'登录遇到问题？',
  helpDetail:'请检查输入法和大写锁定。账号无法使用时，请联系平台管理员核对授权。', work:'我的工作台', logout:'确认退出当前工作账号？',
  pending:'待办事项', waiting:'等待他人', mine:'需要我处理', all:'全部内容', detail:'查看详情', refresh:'刷新', open:'打开工作台',
  preview:'查看学习预览', enlarged:'放大预览', close:'关闭', back:'返回核对', scope:'发布范围', scopeText:'此操作将发布当前版本，目录同步成功后学员才可以访问。', confirmScope:'我已核对版本和发布范围', confirmation:'确认操作',
  submit:'确认', cancel:'取消', code:'内容编码', name:'标题', body:'正文', new:'新建草稿', mode:'读取模式', change:'切换审核模式', edit:'保存修改',
  DRAFT:'草稿', IN_REVIEW:'待审核', APPROVED:'已通过双审', PUBLISHED:'已发布', PUBLISHING:'待同步目录', SYNC_FAILED:'同步失败',
  UNPUBLISHED:'已下架', FORCE_OFFLINE:'强制停止', submitReview:'送审', REVIEW_L1:'初审', REVIEW_L2:'终审', PUBLISH:'发布', SYNC:'同步目录', UNPUBLISH:'普通下架',
  release:'内容与审核', count:'审核记录', modeLabel:'审核模式', DUAL:'双审', SIMPLE:'简审', readOnly:'当前账号仅能查看该阶段。请由有权的同事处理。', missing:'提交前需补全', none:'当前没有符合条件的内容。', reason:'操作原因',
  loadError:'未能读取最新状态。请刷新重试。', notFound:'找不到这份稿件，请核实内容编码。', needCode:'请输入编码和标题。', saved:'操作成功，页面已更新。', uncertain:'请求结果待核实。可使用原请求重试，或刷新最新状态。', retry:'核对原请求',
  rights:'版权凭据编号', report:'审核报告编号', bindRights:'绑定版权', bindReport:'绑定报告', check:'请核对本次操作的内容和版本。', updates:'最近操作', published:'学员目录已同步', version:'版本', action:'操作', diff:'查看改动', unchanged:'没有未保存的改动。', latest:'当前版本', draft:'拟修改为', status:'状态', schedule:'排期', read:'只读', home:'工作台', allDone:'当前没有待办。', recheck:'请先读取最新状态。', conflict:'版本或流程已经变化。请刷新后再核对。', reviewNote:'初审、终审和发布由不同的有权人员完成。',
}
const consoleEn:typeof consoleZh={
  ARCHIVED:'Archived', REJECTED:'Returned', ROLLBACK_PENDING:'Rollback pending', CONFLICT:'Version conflict',
  loginInvalid:'The account or password is incorrect.',loginLocked:'This account is locked. Try again later or contact a platform administrator.',loginLimited:'Too many attempts. Try again later.',loginNoAccess:'This account has no access to the console. Contact a platform administrator.',loginUnavailable:'The sign-in service cannot be reached. Try again shortly.',
  guide:'Quick guide',roles:'My roles and permissions',howTo:'Open an assigned entry. Check its preview and version first. Confirm release after review, or schedule an approved version. Scheduling does not make content visible.',howRecovery:'After a network interruption, look up the original ID. Approval requires a different person.',title:'Editorial workspace',description:'Review, release and quality',login:'Sign in to the console',access:'Use your assigned work account.',help:'Trouble signing in?',helpDetail:'Check Caps Lock and your keyboard layout. Ask an administrator to verify your access.',work:'My workspace',logout:'Sign out of this account?',
  pending:'Work queue',waiting:'Waiting for others',mine:'Assigned to me',all:'All content',detail:'View details',refresh:'Refresh',open:'Open workspace',preview:'Learner preview',enlarged:'Enlarge preview',close:'Close',back:'Back to review',scope:'Release scope',scopeText:'Learners can access this version only after the catalogue syncs.',confirmScope:'I have checked the version and scope',confirmation:'Confirm action',submit:'Confirm',cancel:'Cancel',code:'Content code',name:'Title',body:'Body',new:'Create draft',mode:'Read mode',change:'Switch mode',edit:'Save changes',
  DRAFT:'Draft',IN_REVIEW:'Under review',APPROVED:'Approved',PUBLISHED:'Published',PUBLISHING:'Catalogue pending',SYNC_FAILED:'Sync failed',UNPUBLISHED:'Withdrawn',FORCE_OFFLINE:'Force offline',submitReview:'Send for review',REVIEW_L1:'First review',REVIEW_L2:'Final review',PUBLISH:'Publish',SYNC:'Sync catalogue',UNPUBLISH:'Withdraw',
  release:'Editorial review',count:'Reviews',modeLabel:'Review mode',DUAL:'Dual',SIMPLE:'Simple',readOnly:'Only viewing is available at this stage. Ask an authorised colleague.',missing:'Before submission',none:'No matching entries.',reason:'Reason',loadError:'Unable to read the latest state. Refresh and try again.',notFound:'Check the content code.',needCode:'Enter a code and title.',saved:'Success. The latest state has been loaded.',uncertain:'Result not confirmed. Resend the same request or refresh to check.',retry:'Check request',rights:'Rights reference',report:'Review report reference',bindRights:'Bind rights',bindReport:'Bind report',check:'Check the content and version before continuing.',updates:'Recent activity',published:'Visible in the catalogue',version:'Version',action:'Action',diff:'View changes',unchanged:'No unsaved changes.',latest:'Current version',draft:'Proposed',status:'Status',schedule:'Schedule',read:'View only',home:'Workspace',allDone:'No pending tasks.',recheck:'Read the current state first.',conflict:'The version or workflow changed. Refresh to review.',reviewNote:'First review, final review and release require separate people.',
}
export const consoleText = (locale:string)=>locale.startsWith('en') ? consoleEn : consoleZh
const operationsZh={
  schedule:'发布排期', scheduled:'已排期，到时复核版本后再上架', scheduledEmpty:'暂无待排期的已批准版本。', create:'创建排期', time:'发布时间（当前设备时区）', check:'核对排期', future:'请选择未来的时间。', cancel:'取消排期',
  lookup:'查询原申请', reference:'申请单号', request:'提交独立复核', requestCheck:'核对对象、动作和原因后提交。申请需要另一人复核。', unknown:'还没有核实结果，请检查单号或重新查询。', submitted:'已提交独立复核', return:'返回人工恢复', review:'待独立复核', approved:'已批准', rejected:'已驳回', executed:'已执行', failed:'执行失败', readonly:'只读', noSelf:'申请人不能审批自己的申请。', queryAgain:'重新查询',
}
export const operationsText=(locale:string):typeof operationsZh=>locale.startsWith('en') ? {
  schedule:'Release schedule',scheduled:'Scheduled. The version will be checked before publication.',scheduledEmpty:'No approved version is waiting.',create:'Schedule release',time:'Release time (device time zone)',check:'Confirm time',future:'Choose a future time.',cancel:'Cancel schedule',
  lookup:'Check previous request',reference:'Request ID',request:'Submit for review',requestCheck:'Confirm the target, action and reason. A different person must review it.',unknown:'Result unconfirmed. Check the request ID and try again.',submitted:'Submitted for review',return:'Back to recovery',review:'Awaiting review',approved:'Approved',rejected:'Rejected',executed:'Executed',failed:'Failed',readonly:'Read only',noSelf:'A requester cannot approve their own request.',queryAgain:'Check again',
}:operationsZh

const revisionZh={
  savingPlan:'正在生成初始安排…', retryPlan:'重新生成安排', adjustPlan:'保存并重排未开始的任务', impact:'调整每天的时间会重排未开始的任务，保留已完成的练习及复习时间。', retryAdjust:'目标已保存，计划还没有更新。请重试。', skip:'暂不定级，先开始学习', skipHint:'按目标生成保守的初始安排，不产生等级或分数。',
  previewChanged:'学习记录有变化，尚未分享。请查看最新摘要并重新确认。',
  recheckDay:'今日进度待核对，请查看今日任务', noDue:'今天没有到期复习', nextReview:'下次到期时会自动加入今日任务。',
  required:'今天的学习任务', dailyResult:'查看今日日报', todayGo:'开始今日任务', remaining:'待完成', extra:'额外练习', extraRule:'加练单独记录，不算今日任务。', complete:'今日学习已完成',
  original:'原题重练', example:'正确例句', chosen:'你的选择', similar:'同类补练', returnSource:'回到原题', proof:'原文依据', noProof:'这道题还没有关联依据段落，可在原文中查找。', returnQuestion:'回到第', question:'题',
  previous:'原阅读位置', history:'第一次的结果会保留，再练不会改变它。', unavailable:'成绩暂未核实，请重新读取。', later:'稍后再查', waiting:'待确认的作答', resumeCheck:'核对原提交', awaitingReceipt:'请先核对原提交。查不到结果时，需要重新选择答案。', resend:'没有查到已交卷记录，请重新选择后提交。', recheck:'重新核对',
  card:'回看原词', flip:'翻开释义', free:'回顾不计分，也不会改变复习日期。', due:'到期复习作答', dueNote:'到期作答由系统判分，结果会更新下次复习时间。', continueAt:'续读第', report:'日报与周报分享', returnRecap:'回到本轮复盘', daily:'今天的日报',
  public:'分享范围', audience:'任何持有链接的人都能只读查看以下摘要。链接 7 天后失效，撤销后无法再打开。', noDetail:'不展示账号、作答内容或具体错题。', newCount:'新学', reviewCount:'复习', range:'统计区间', nextStep:'下一步建议', duration:'学习时长', none:'暂无记录', minutes:'分钟', create:'生成只读链接', invalid:'没有可以公开的本期报告。', suggestion:'官网建议每天学习', preference:'通过成人确认后可调整，已有学习目标优先。', try:'返回免注册试学', faq:'试学会计入学习进度吗？', notice:'试学只在当前页面提供反馈。正式学习记录从学习端开始。', fix:'换一个选项再试。', historyLink:'查看学习报告',
}
const revisionEn:typeof revisionZh={
  savingPlan:'Preparing your plan…', retryPlan:'Retry plan', adjustPlan:'Save and update remaining tasks', impact:'Changing your daily time updates unstarted tasks. Completed work and review dates stay intact.', retryAdjust:'Goal saved. Retry the plan update.', skip:'Start without an assessment', skipHint:'Begin with a conservative plan based on your goal, without a level or score.',
  previewChanged:'Your report changed. Nothing was shared. Review the updated summary and confirm again.',
  recheckDay:'Check today’s tasks to confirm progress', noDue:'No reviews due', nextReview:'Your next review will appear here when due.',
  required:'Today’s learning',dailyResult:'View daily report',todayGo:'Start today’s task',remaining:'remaining',extra:'Extra practice',extraRule:'Extra practice is graded separately and does not count towards today’s tasks.',complete:'All tasks complete',
  original:'Retry the same question',example:'Correct example',chosen:'Your choice',similar:'Similar practice',returnSource:'Back to original',proof:'Evidence',noProof:'No passage is linked. Check the text.',returnQuestion:'Back to question ',question:'',previous:'Reading position',history:'Your first result is kept. Practising again does not change it.',unavailable:'Could not verify results. Reload to retry.',later:'Check later',waiting:'Pending answers',awaitingReceipt:'Check the original submission. If no result is found, choose an answer again.', resumeCheck:'Check submission',resend:'No saved submission found. Choose again to submit.',recheck:'Check again',
  card:'Review this word',flip:'Reveal meaning',free:'This review does not affect scores or scheduling.',due:'Graded review',dueNote:'A graded answer will update the next review time.',continueAt:'Continue from paragraph ',report:'Share daily or weekly reports',returnRecap:'Return to recap',daily:'Daily report',
  public:'What others will see',audience:'Anyone with the link can view this summary for 7 days. Revoke it to stop access.',noDetail:'Account details, responses and specific errors stay private.',newCount:'New',reviewCount:'Reviewed',range:'Period',nextStep:'Next step',duration:'Study time',none:'No record',minutes:'min',create:'Create read-only link',invalid:'No report available to share.',suggestion:'Suggested daily target',preference:'Adjust later. Your existing target takes priority.',try:'Back to the free trial',faq:'Does the trial count towards my progress?',notice:'The trial gives feedback on this page only. Start in the learning app to save progress.',fix:'Try a different option.',historyLink:'Learning reports',
}
export const revisionText=(locale:string)=>locale.startsWith('en')?revisionEn:revisionZh

/** One allowlist for the pre-issue disclosure and the anonymous reader.
 * The report endpoint uses a half-open range. Show the last included day. */
export function publicReportSummary(value:unknown, locale:string) {
  const source=value && typeof value==='object' ? value as Record<string,unknown> : {}
  const label=revisionText(locale)
  const clean=(field:string)=>typeof source[field]==='string'?source[field] as string:''
  const numeric=(field:string)=>typeof source[field]==='number' && Number.isFinite(source[field]) && Number(source[field])>=0
    ? new Intl.NumberFormat(locale).format(Number(source[field])):label.none
  const start=clean('periodStart').slice(0,10)
  const end=Date.parse(clean('periodEndExclusive').slice(0,10)+'T00:00:00Z')
  const last=Number.isFinite(end) ? new Date(end-86400000).toISOString().slice(0,10) : ''
  const range=start && last ? (start===last ? start : start+' – '+last) : label.none
  const duration=source.durationStatus==='COUNTED' && typeof source.activeMillis==='number'
    ? new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(source.activeMillis/60000)+' '+label.minutes
    : null // Study time is not measured yet, so callers leave the line out.
  return {range,copy:clean('copy'),newItems:numeric('newItems'),reviewItems:numeric('reviewItems'),duration,
    suggestion:clean('suggestion')||label.none}
}

const releaseZh={
  draftDiff:'草稿改动', publishDiff:'查看发布差异', live:'学习目录线上版', proposed:'待发布版本', first:'首次发布，学习目录中没有旧版。', offline:'先前版本已不在学习目录中。', synced:'当前版本已在学习目录中。', location:'目录位置', path:'学习首页 / 内容书架', audience:'可见人群', access:'已通过成人资格、具备有效同意和内容访问权的学员。', effect:'发布后仍需同步目录。同步成功后，新进入的学员看到待发版，已锁定的学习会话继续使用原版。', changeTitle:'标题有改动', changeBody:'正文有改动', same:'标题和正文没有变化。',
  older:'查看更早的申请', recent:'最近的恢复申请', myRequest:'我提交的申请', noRequest:'暂无可继续处理的申请。', review:'待独立复核', nextReview:'由另一位有权人员批准或驳回。', nextExecute:'由恢复执行人员核对后执行。', end:'处理已结束，可查看申请记录。', next:'下一步', clear:'清空查询', open:'继续查看', own:'我提交', other:'待我复核', scheduling:'已排期，尚未上架', publish:'发布人确认范围后发布', sync:'发布人同步学习目录', firstReview:'初审人核对', finalReview:'终审人核对', edit:'教研编辑补全后送审', catalog:'已在学习目录展示', history:'保留已查记录', unavailable:'已保留上次查看的内容，请确认单号后重试。'
}
export const releaseText=(locale:string):typeof releaseZh=>locale.startsWith('en')?{
 draftDiff:'Draft edits',publishDiff:'Compare versions',live:'Live in catalogue',proposed:'Proposed version',first:'First publication. No previous version is live.',offline:'The previous version is no longer listed.',synced:'This version is already in the catalogue.',location:'Destination',path:'Learn / Bookshelf',audience:'Audience',access:'Eligible adults with active consent and access rights.',effect:'Publish and sync the catalogue. New sessions use the new version. Pinned sessions keep their original version.',changeTitle:'Title changed',changeBody:'Body changed',same:'Title and body unchanged.',
 older:'Earlier requests', recent:'Recent requests',myRequest:'My requests',noRequest:'No requests available.',review:'Awaiting review',nextReview:'A different reviewer must approve or reject.',nextExecute:'An operator must verify before execution.',end:'Processing finished. View the request.',next:'Next',clear:'Clear search',open:'View details',own:'My request',other:'For my review',scheduling:'Scheduled, not live',publish:'Publisher confirms scope',sync:'Publisher syncs the catalogue',firstReview:'First review',finalReview:'Final review',edit:'Editor prepares the submission',catalog:'Visible in catalogue',history:'Previous checks',unavailable:'Previous details retained. Check the ID and retry.',
}:releaseZh
