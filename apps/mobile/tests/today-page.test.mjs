import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { noticeStub } from './helpers/notice.mjs'

const appRoot = path.resolve(import.meta.dirname, '..')
const repoRoot = path.resolve(appRoot, '..', '..')
const pagePath = 'src/pages/today/today.vue'
const helperPath = 'src/pages/today/today-view.ts'
const req = createRequire(path.join(appRoot, 'package.json'))
const vue = req('vue')

function load(relativePath, modules) {
  const source = fs.readFileSync(path.join(appRoot, relativePath), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled)((name) => {
    if (!(name in modules)) throw new Error(`Unexpected import ${name} in ${relativePath}`)
    return modules[name]
  }, module, module.exports)
  return module.exports
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function loadPage({ allowed = true, hash = '' } = {}) {
  const source = fs.readFileSync(path.join(appRoot, pagePath), 'utf8')
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  const calls = { ensure: 0, loadHome: 0, navigate: [], tabs: [] }
  let resolveGate = () => {}
  const gate = typeof allowed === 'boolean'
    ? Promise.resolve(allowed)
    : new Promise((resolve) => { resolveGate = resolve })
  const session = vue.reactive({ identityRevision: 1, isAuthenticated: true, verifiedSubject: 'subject-a' })
  const store = vue.reactive({
    homeStatus: 'idle',
    planQueueStatus: 'idle',
    home: null,
    planQueue: null,
    planNotice: null,
    loadHome: async () => { calls.loadHome += 1 },
    refreshHome: async () => { calls.refreshHome = (calls.refreshHome ?? 0) + 1; return true },
  })
  const shown = []
  const hidden = []
  const unmounted = []
  globalThis.window = { location: { hash } }
  const helper = load(helperPath, {})
  const plan = load('src/domain/plan-today.ts', {})
  const modules = {
    vue: { ...vue, onUnmounted: (callback) => unmounted.push(callback) },
    '@dcloudio/uni-app': { onShow: (callback) => shown.push(callback), onHide: (callback) => hidden.push(callback) },
    '@englishflow/i18n': { interpolate: (message, values = {}) => String(message).replace(/\{(\w+)\}/g, (_match, key) => String(values[key] ?? '')) },
    '../../components/MobilePageHeader.vue': {},
        '../../platform/notice': noticeStub(),
    '../../components/b10/LearningPracticePanel.vue': {},
    '../../platform/experience': {
      mobileT: (key) => `mobile.${key}`,
      backMobile: () => { calls.navigate.push('back') },
      useMobileExperience: () => ({ experienceStyle: {}, experienceMotion: 'full' }),
    },
    '../../platform/uni-runtime': {
      getUniRuntime: () => ({ switchTab: ({ url }) => { calls.tabs.push(url) } }),
      openUniPage: (url) => { calls.navigate.push(url) },
    },
    '../../auth/navigation': { ensureMobilePageAccess: async (target) => { calls.ensure += 1; calls.target = target; return gate } },
    '../../domain/plan-today': plan,
    '../../../../../packages/domain/src/local-practice/daily-budget': load('../../packages/domain/src/local-practice/daily-budget.ts', {}),
    '../../stores/learner-content': { useLearnerContentStore: () => store },
    '../../stores/session': { useSessionStore: () => session },
    './today-view': helper,
    '../../platform/touch': { refreshFailed: () => { calls.refreshFailed = (calls.refreshFailed ?? 0) + 1 } },
  }
  const exported = `${script}\nexport const __refs = { visual, design, frame, measured, summary, launchTask, message, dueRows, arrangementFacts, practiceTaskId };\nexport const __test = { viewTask, openPlanEmpty };\n`
  const compiled = ts.transpileModule(exported, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const scope = vue.effectScope()
  const module = scope.run(() => {
    const current = { exports: {} }
    new Function('require', 'module', 'exports', compiled)((name) => {
      if (!(name in modules)) throw new Error(`Unexpected import ${name} in ${pagePath}`)
      return modules[name]
    }, current, current.exports)
    return current
  })
  return { source, calls, session, store, shown, hidden, unmounted, resolveGate, scope, refs: module.exports.__refs, test: module.exports.__test }
}

test('today helper reads the route, launches only a real content pointer, and measures only confirmed minutes', () => {
  const helper = load(helperPath, {})
  const previousWindow = globalThis.window
  const previousPages = globalThis.getCurrentPages
  try {
    globalThis.window = { location: { hash: '' } }
    delete globalThis.getCurrentPages
    assert.equal(helper.observedTopPath(), null)
    assert.equal(helper.routeStillToday(), true)
    globalThis.window = { location: { hash: '#/pages/home/home?from=today' } }
    assert.equal(helper.routeStillToday(), false)
    globalThis.window = { location: { hash: '#/pages/today/today?task=1' } }
    assert.equal(helper.routeStillToday(), true)
    const blank = { id: 'blank', status: 'AVAILABLE', contentCode: '  ', practiceRef: 'dropped-ref' }
    assert.equal(helper.canLaunchTask(blank), false)
    assert.equal(helper.launchUrl(blank), null)
    const live = { id: 'live', status: 'IN_PROGRESS', contentCode: 'live-1' }
    assert.equal(helper.launchUrl(live), '/pages/learn/learn?contentCode=live-1&taskId=live')
    assert.equal(helper.progressFacts(null), null)
    assert.equal(helper.progressFacts({ stale: true, targetMinutes: 20, completedMinutes: 8 }), null)
    assert.equal(helper.progressFacts({ stale: false, targetMinutes: 0, completedMinutes: 8 }), null)
    assert.deepEqual(helper.progressFacts({ stale: false, targetMinutes: 20, completedMinutes: 8 }), { percent: 40, remaining: 12, target: 20, done: 8 })
    assert.equal(helper.confirmedDeferredCount('loading', 2), null)
    assert.equal(helper.confirmedDeferredCount('ready', 2), 2)
    assert.equal(helper.todayVisual({ homeStatus: 'offline', planStatus: 'empty', taskCount: 0, emptyReason: 'NO_PLAN' }), 'offline')
    assert.equal(helper.todayVisual({ homeStatus: 'error', planStatus: 'empty', taskCount: 0, emptyReason: null }), 'error')
    assert.equal(helper.todayVisual({ homeStatus: 'forbidden', planStatus: 'idle', taskCount: 0, emptyReason: null }), 'forbidden')
    assert.equal(helper.todayVisual({ homeStatus: 'ready', planStatus: 'loading', taskCount: 2, emptyReason: null }), 'ready')
    assert.equal(helper.todayVisual({ homeStatus: 'empty', planStatus: 'error', taskCount: 0, emptyReason: null }), 'plan-failed')
    assert.equal(helper.todayVisual({ homeStatus: 'empty', planStatus: 'empty', taskCount: 0, emptyReason: 'NO_PLAN' }), 'no-plan')
    assert.equal(helper.todayVisual({ homeStatus: 'empty', planStatus: 'empty', taskCount: 0, emptyReason: 'COMPLETED' }), 'completed')
    assert.equal(helper.todayVisual({ homeStatus: 'empty', planStatus: 'empty', taskCount: 0, emptyReason: 'NO_CONTENT' }), 'no-content')
    assert.equal(helper.todayVisual({ homeStatus: 'empty', planStatus: 'empty', taskCount: 0, emptyReason: 'NO_DUE_REVIEW' }), 'no-due')
    assert.equal(helper.todayVisual({ homeStatus: 'empty', planStatus: 'empty', taskCount: 0, emptyReason: null }), 'no-tasks')
    assert.equal(helper.frameAssets('offline').mascot.endsWith('/figma-today-355-5246/30fb0de0-e94b-4e24-9146-d82488c588f2.svg'), true)
    assert.equal(helper.frameAssets('error').glow.endsWith('/figma-today-355-5315/912fb261-3612-4e6f-b5a1-dc9136b1cacd.svg'), true)
    assert.equal(helper.frameAssets('forbidden').chev.endsWith('/figma-today-355-5453/0bdb70d3-3c91-4809-b937-c8ec6361efad.svg'), true)
    assert.equal(helper.frameAssets('no-plan').calendar.endsWith('/figma-today-166-11635/6497d25f-361a-4dc5-b0db-6a68b7de1f8e.svg'), true)
    assert.equal(JSON.stringify(helper.TODAY_ASSETS).includes('355-5384'), false)
    assert.equal(JSON.stringify(helper.TODAY_ASSETS).includes('7fa481fd'), false)
  } finally {
    globalThis.window = previousWindow
    globalThis.getCurrentPages = previousPages
  }
})

test('today page keeps the gate in front of the read and does not launch a blank pointer', async () => {
  const denied = loadPage({ allowed: false })
  await denied.shown[0]()
  assert.equal(denied.calls.ensure, 1)
  assert.equal(denied.calls.target, '/pages/today/today')
  assert.equal(denied.calls.refreshHome ?? 0, 0)
  denied.scope.stop()

  const held = loadPage({ allowed: null })
  const pending = held.shown[0]()
  await flush()
  held.hidden[0]()
  held.resolveGate(true)
  await pending
  await flush()
  assert.equal(held.calls.refreshHome ?? 0, 0)
  held.scope.stop()

  const away = loadPage({ hash: '#/pages/home/home' })
  await away.shown[0]()
  assert.equal(away.calls.ensure, 0)
  assert.equal(away.calls.refreshHome ?? 0, 0)
  away.scope.stop()

  const page = loadPage()
  await page.shown[0]()
  await flush()
  assert.equal(page.calls.refreshHome, 1)
  page.store.homeStatus = 'ready'
  page.store.planQueueStatus = 'ready'
  page.store.planQueue = { emptyReason: 'READY', deferredCount: 2, explanation: null, firstLearning: null, arrangements: [], algorithmVersion: 'SM2_Q03_V1' }
  page.store.home = {
    stale: false,
    targetMinutes: 20,
    completedMinutes: 8,
    tasks: [
      { id: 'done', status: 'COMPLETED', title: '问候复习', minutes: 5, contentCode: 'greet' },
      { id: 'live', status: 'IN_PROGRESS', title: '服务端进行中的课', minutes: 8, contentCode: 'live-1' },
      { id: 'blank', status: 'AVAILABLE', title: '没有内容指针', minutes: 4, contentCode: ' ' },
    ],
  }
  await flush()
  assert.equal(page.refs.visual.value, 'ready')
  assert.equal(page.refs.measured.value.percent, 40)
  assert.equal(page.refs.summary.value, 'mobile.todayPage.remaining；mobile.todayPage.deferred')
  assert.equal(page.refs.launchTask.value.id, 'live')
  page.test.viewTask(page.store.home.tasks[2])
  page.test.viewTask(page.store.home.tasks[1])
  assert.deepEqual(page.calls.navigate, ['/pages/learn/learn?contentCode=live-1&taskId=live'])
  page.session.identityRevision += 1
  await flush()
  assert.equal(page.calls.refreshHome, 2)
  page.scope.stop()
})

test('L29 late page-entry refresh cannot close feedback for a task opened during that refresh', async () => {
  const page=loadPage()
  try {
    page.store.homeStatus='ready'
    page.store.planQueueStatus='ready'
    page.store.home={tasks:[]}
    const target='ltask_due_266002'
    page.store.planQueue={emptyReason:'READY',arrangements:[
      {durableItemId:'266002',serverArrangement:'DUE',practiceTaskId:target,confirmedPracticeRef:true}
    ]}
    let finish
    page.store.refreshHome=()=>new Promise(resolve=>{finish=resolve})
    page.shown[0]()
    await flush()
    page.refs.practiceTaskId.value=target
    page.store.planQueue={emptyReason:'COMPLETED',arrangements:[]}
    finish(true)
    await flush()
    assert.equal(page.refs.practiceTaskId.value,target)
    page.session.identityRevision++
    assert.equal(page.refs.practiceTaskId.value,'')
  } finally { page.scope.stop() }
})

test('L29 a denied refresh still clears a new practice panel', async () => {
  const page=loadPage()
  try {
    let finish
    page.store.refreshHome=()=>new Promise(resolve=>{finish=resolve})
    page.shown[0]()
    await flush()
    page.refs.practiceTaskId.value='ltask_due_266002'
    page.store.homeStatus='forbidden'
    finish(true)
    await flush()
    assert.equal(page.refs.practiceTaskId.value,'')
  } finally { page.scope.stop() }
})

test('returning from vocabulary keeps a due draft and dismisses an assignment completed on another device', async () => {
  const page = loadPage()
  const target = 'ltask_due_266002'
  try {
    page.store.homeStatus = 'empty'
    page.store.planQueueStatus = 'ready'
    page.store.home = { tasks: [] }
    page.store.planQueue = { emptyReason: 'READY', arrangements: [{
      durableItemId: '266002', serverArrangement: 'DUE', practiceTaskId: target, confirmedPracticeRef: true,
    }] }
    page.refs.practiceTaskId.value = target
    page.shown[0]()
    await flush()
    assert.equal(page.refs.practiceTaskId.value, target)
    page.hidden[0]()
    page.store.planQueue = { emptyReason: 'COMPLETED', arrangements: [] }
    page.shown[0]()
    await flush()
    assert.equal(page.refs.practiceTaskId.value, '')
    assert.equal(page.refs.visual.value, 'completed')
    page.refs.practiceTaskId.value = target
    page.session.verifiedSubject = 'another-subject'
    page.session.identityRevision++
    assert.equal(page.refs.practiceTaskId.value, '')
  } finally { page.scope.stop() }
})

test('a cached assignment cannot mask a denied or unavailable plan on re-entry', async () => {
  for (const [home, queue, visual] of [['forbidden', 'idle', 'forbidden'], ['empty', 'error', 'plan-failed']]) {
    const page = loadPage()
    try {
      page.store.homeStatus = home
      page.store.planQueueStatus = queue
      page.refs.practiceTaskId.value = 'ltask_due_266002'
      page.shown[0]()
      await flush()
      assert.equal(page.refs.practiceTaskId.value, '')
      assert.equal(page.refs.visual.value, visual)
    } finally { page.scope.stop() }
  }
})

test('today source keeps the catalog and empty pins and does not mount the login frame', () => {
  const vueSource = fs.readFileSync(path.join(appRoot, pagePath), 'utf8')
  const helperSource = fs.readFileSync(path.join(appRoot, helperPath), 'utf8')
  const copySource = fs.readFileSync(path.join(repoRoot, 'packages/i18n/src/mobile-resources/today-page.ts'), 'utf8')
  const storeSource = fs.readFileSync(path.join(appRoot, 'src/stores/learner-content.ts'), 'utf8')
  assert.equal((vueSource.match(/ensureMobilePageAccess\('/g) ?? []).length, 1)
  assert.match(vueSource, /ensureMobilePageAccess\('\/pages\/today\/today'\)/)
  assert.match(vueSource, /store\.refreshHome\(\)/)
  assert.match(vueSource, /viewTask\(task\)/)
  assert.doesNotMatch(vueSource, /store\.completeTask\(/)
  assert.match(vueSource, /store\.homeStatus === 'unavailable'[\s\S]*?role="status"/)
  assert.match(vueSource, /课程列表暂不可用/)
  assert.match(vueSource, /@click="store\.loadHome\(\)"/)
  assert.match(vueSource, /v-if="store\.home && !store\.home\.tasks\.length" class="empty">今天还没有安排任务。/)
  assert.match(vueSource, /v-for="task in store\.home\?\.tasks"/)
  assert.doesNotMatch(vueSource, /contentStatus === 'UNAVAILABLE'.*课程暂时不可用/)
  assert.doesNotMatch(`${vueSource}\n${helperSource}`, /355-5384|登录状态已失效|一般现在时|去做定级测评|67%|store\.progress|7fa481fd|网络已断开|SM2_Q03_V1/)
  assert.match(vueSource, /data-algorithm-version/)
  assert.match(vueSource, /\.today-ready \{[^}]*gap: 16px/)
  assert.match(vueSource, /\.today-cta \{[^}]*min-height: 44px/)
  assert.match(vueSource, /\.today-cta \{[^}]*line-height: 1\.5/)
  assert.match(vueSource, /\.today-cta \{[^}]*var\(--v2-grad\)/)
  assert.match(vueSource, /\.today-cta::after \{[^}]*border: 0/)
  assert.match(vueSource, /class="today-bar ios-bar"/)
  assert.match(vueSource, /calc\(30px \+ env\(safe-area-inset-bottom\)\)/)
  assert.match(copySource, /offlineTitle: '今日任务暂时无法读取'/)
  assert.match(storeSource, /homeStatus\.value = 'offline'/)
  assert.doesNotMatch(storeSource, /homeStatus\.value = 'error'/)
  const helper = load(helperPath, {})
  for (const asset of Object.values(helper.TODAY_ASSETS)) {
    assert.equal(fs.existsSync(path.join(appRoot, 'src', asset.slice(1))), true, asset)
  }
  for (const asset of [
    'src/static/figma-today-355-5384/d7bc5516-cdd8-4a2b-9e0a-f261da7c3051.svg',
    'src/static/figma-today-355-5384/3811e537-8ab8-49e6-8d31-ac63b800c0ae.svg',
    'src/static/figma-today-355-5384/9c7e1df4-24e4-438b-aa3b-61fe645e1bca.svg',
  ]) {
    assert.equal(fs.existsSync(path.join(appRoot, asset)), true, asset)
  }
})

function practiceRef(questionItemId, contentVersionId = 266100) {
  return { contentCode: 'p1.placement.v1', contentVersionId, questionItemId }
}

function dueItem(itemId, questionItemId = itemId) {
  return {
    itemId,
    stage: 'NEW',
    dueAt: '2026-11-06T00:00:00.000000Z',
    arrangement: 'DUE',
    practiceRef: practiceRef(questionItemId),
  }
}

test('today keeps confirmed due rows on the ready list', async () => {
  const plan = load('src/domain/plan-today.ts', {})
  const copy = load('../../packages/i18n/src/mobile-resources/today-page.ts', {})
  assert.equal(copy.todayPageCopy(false).dueItemTitle, '到期复习')
  assert.equal(copy.todayPageCopy(true).dueItemTitle, 'Due for review')
  assert.equal(copy.todayPageCopy(false).dueItemMeta, '已排入今日复习，暂不能在此作答')
  assert.equal(copy.todayPageCopy(true).dueItemMeta, 'Scheduled for today. Practice is unavailable here.')

  const parsed = plan.parsePlanTodayQueue({
    data: {
      planId: 'plan-b91',
      status: 'ACTIVE',
      planVersion: 2,
      targetMinutes: 30,
      emptyReason: 'READY',
      deferredCount: 1,
      count: 4,
      algorithmVersion: 'SM2_Q03_V1',
      items: [
        dueItem('266001'),
        { ...dueItem('266002'), practiceTaskId: 'ltask_due_266002' },
        dueItem('266003'),
        dueItem('266001'),
        { itemId: '266004', stage: 'NEW', arrangement: 'DEFERRED', arrangementCopy: '今天排不下，已顺延，这不是欠账。', practiceRef: practiceRef('266004') },
        { itemId: '266010', stage: 'NEW', practiceRef: practiceRef('266010') },
        { itemId: 'bad-ref', stage: 'NEW', arrangement: 'DUE', practiceRef: 'dropped-ref' },
        { itemId: 'bad-version', stage: 'NEW', arrangement: 'DUE', practiceRef: practiceRef('bad-version', 0) },
        { itemId: 266011, stage: 'NEW', arrangement: 'DUE', practiceRef: practiceRef('266011') },
        { stage: 'NEW', arrangement: 'DUE', practiceRef: practiceRef('266009') },
      ],
    },
  })
  const rows = plan.readableDueItems(parsed.arrangements)
  assert.deepEqual(rows, [{ itemId: '266001' }, { itemId: '266002', practiceTaskId: 'ltask_due_266002' }, { itemId: '266003' }])
  assert.deepEqual(Object.keys(rows[0]), ['itemId'])
  assert.equal(parsed.arrangements[0].durableItemId, '266001')
  assert.equal(parsed.arrangements[0].serverArrangement, 'DUE')
  assert.equal(parsed.arrangements[0].confirmedPracticeRef, true)
  assert.equal(JSON.stringify(parsed.arrangements).includes('contentCode'), false)
  assert.equal(JSON.stringify(parsed.arrangements).includes('questionItemId'), false)
  const deferred = parsed.arrangements.find((item) => item.durableItemId === '266004')
  assert.equal(deferred.serverArrangement, 'DEFERRED')
  assert.equal(plan.arrangementLabel(deferred.arrangement, deferred.arrangementCopy), '今天排不下，已顺延，这不是欠账。')
  assert.equal(parsed.arrangements.find((item) => item.durableItemId === 'bad-ref').confirmedPracticeRef, false)
  assert.equal(parsed.arrangements.find((item) => item.durableItemId === '266010').serverArrangement, null)
  assert.equal(parsed.arrangements.some((item) => item.durableItemId === '266011' || item.durableItemId === '266009'), false)

  const vueSource = fs.readFileSync(path.join(appRoot, pagePath), 'utf8')
  const readyAt = vueSource.indexOf('v-if="visual === \'ready\'" class="today-ready"')
  const dueAt = vueSource.indexOf(':data-due-item-id="item.itemId"')
  const noTasksAt = vueSource.indexOf('v-else-if="visual === \'no-tasks\'"')
  assert.ok(readyAt >= 0 && dueAt > readyAt && noTasksAt > dueAt)
  assert.doesNotMatch(vueSource, /v-else-if="dueRows\.length"/)
  assert.match(vueSource, /<template v-for="item in dueRows" :key="item\.itemId">/)
  assert.match(vueSource, /<button v-if="item\.practiceTaskId"[^>]*@click="practiceTaskId = item\.practiceTaskId"/)
  assert.match(vueSource, /<view v-else class="today-row" :data-due-item-id="item\.itemId">/)
  assert.match(vueSource, /v-if="visual === 'ready' && \(store\.home\?\.tasks\.length \?\? 0\) > 0 && summary"/)
  assert.match(vueSource, /v-if="\(store\.home\?\.tasks\.length \?\? 0\) > 0 && measured"/)
  assert.match(vueSource, /v-else-if="visual === 'ready' && launchTask"/)

  const page = loadPage()
  await page.shown[0]()
  await flush()
  page.store.homeStatus = 'empty'
  page.store.planQueueStatus = 'ready'
  page.store.home = { stale: false, targetMinutes: 30, completedMinutes: 0, tasks: [] }
  page.store.planQueue = parsed
  await flush()
  assert.equal(page.refs.visual.value, 'ready')
  assert.equal(page.refs.launchTask.value, null)
  assert.deepEqual(page.refs.dueRows.value, rows)
  const factIds = page.refs.arrangementFacts.value.map((item) => item.durableItemId)
  assert.equal(factIds.includes('266004'), true)
  assert.equal(factIds.includes('266001') || factIds.includes('266002') || factIds.includes('266003'), false)

  page.store.homeStatus = 'ready'
  page.store.home = {
    stale: false,
    targetMinutes: 30,
    completedMinutes: 0,
    tasks: [{ id: 'live', status: 'IN_PROGRESS', title: '服务端进行中的课', minutes: 8, contentCode: 'live-1' }],
  }
  await flush()
  assert.equal(page.refs.visual.value, 'ready')
  assert.deepEqual(page.refs.dueRows.value, [{ itemId: '266002', practiceTaskId: 'ltask_due_266002' }])
  assert.equal(page.refs.launchTask.value.id, 'live')
  page.test.viewTask(page.store.home.tasks[0])
  assert.deepEqual(page.calls.navigate, ['/pages/learn/learn?contentCode=live-1&taskId=live'])

  page.store.homeStatus = 'empty'
  page.store.home = { stale: false, targetMinutes: 30, completedMinutes: 0, tasks: [] }
  page.store.planQueue = plan.parsePlanTodayQueue({ data: { targetMinutes: 30, emptyReason: 'READY', items: [] } })
  await flush()
  assert.equal(page.refs.visual.value, 'no-tasks')
  assert.deepEqual(page.refs.dueRows.value, [])

  page.store.planQueue = parsed
  page.store.homeStatus = 'error'
  await flush()
  assert.equal(page.refs.visual.value, 'error')
  assert.equal(page.refs.launchTask.value, null)
  page.scope.stop()
})
