// L15-01. Real web/H5 owner round trips with one dedicated, repeatable synthetic player.
import { createHash, X509Certificate } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { localBrowserContext, loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { localCertificate, gatewayOrigin } from '../../../scripts/dev/local-iam.mjs'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { root, secureLocalDirectory } from '../../../scripts/dev/windows/local.mjs'
import { buildCurriculum } from '../../../scripts/content/local-curriculum.mjs'

const fixture = 'game-qa'
const { host, services } = JSON.parse(readFileSync(join(root,'config/local-ports.json'), 'utf8'))
const api = gatewayOrigin + '/api/v1/games/local/rounds'
const growthApi = gatewayOrigin + '/api/v1/games/local/growth'
const roomApi = gatewayOrigin + '/api/v1/social/local/study-room'
const studying = process.argv.includes('--room-only')
const appearance = process.argv.includes('--appearance')
const closed = process.argv.includes('--expect-closed')
const gameCodes = ['SENTENCE_TRAIN','WORD_MATCH','WORD_DEFENSE','WORD_PUZZLE']
const { lessons } = buildCurriculum()
// Solve only from the displayed tiles and the editorial examples, without a server answer field.
const sentences = new Set(lessons.flatMap(unit => unit.grammar.questions.map(q =>
  q.model.replace(/（[^）]*）/gu, '').trim().replace(/\s+/gu,' '))))
const dictionary = new Map(lessons.flatMap(unit => unit.words.map(word => [word.headword, word.meaningCn])))
const directory = join(root,'.runtime/local-game-browser')
const verify = (ok, code) => { if (!ok) throw new Error(code) }

async function prepare(name = fixture) {
  const client = localClient()
  try {
    await client.start(name)
    await client.qualify()
    await client.call('GET','/learner/targets',undefined,[200,404])
    if (client.calls.at(-1).status === 404) await client.call('PUT','/learner/targets',
      { expectedStateVersion:0,goalCode:'ZERO_BASIS',targetLevel:'A1',dailyQuotaMinutes:15,status:'ACTIVE' },[200,201])
  } finally { await client.finish() }
}

function orderSentence(tiles, order = []) {
  if (order.length === tiles.length) return sentences.has(order.map(i => tiles[i]).join(' ')) ? order : null
  for (let i = 0; i < tiles.length; i++) if (!order.includes(i)) {
    const candidate = orderSentence(tiles,[...order,i])
    if (candidate) return candidate
  }
}

async function solve(lab, code) {
  const buttons = lab.locator('[data-game-tile]')
  const tiles = (await buttons.allInnerTexts()).map(value => value.trim().replace(/\s+/gu,' '))
  if (code === 'WORD_MATCH') {
    const slots = lab.locator('[data-game-word]')
    const words = (await slots.allInnerTexts()).map(value => value.trim().match(/^[a-z]+/u)?.[0])
    verify(words.length === 3, 'words')
    for (const [i, word] of words.entries()) {
      const index = tiles.indexOf(dictionary.get(word))
      verify(index >= 0,'dictionary')
      await slots.nth(i).click()
      await buttons.nth(index).click()
    }
    return
  }
  let solution
  if (code === 'SENTENCE_TRAIN') {
    solution = orderSentence(tiles)
  } else {
    const meaning = (await lab.locator('[data-game-instruction]').innerText()).trim()
    if (code === 'WORD_DEFENSE') solution = [tiles.findIndex(word => dictionary.get(word) === meaning)]
    else {
      const key = [...tiles].sort().join('')
      const match = [...dictionary.entries()].find(([word, gloss]) => gloss === meaning && [...word].sort().join('') === key)
      verify(match,'puzzle')
      solution = []
      for (const letter of match[0]) solution.push(tiles.findIndex((tile,i) => tile === letter && !solution.includes(i)))
    }
  }
  verify(solution?.length && solution.every(index => index >= 0), 'solution')
  for (const index of solution) await buttons.nth(index).click()
}

await prepare()
mkdirSync(directory,{ recursive:true,mode:0o700 })
secureLocalDirectory(directory)
const output = mkdtempSync(join(directory,'check-'))
const pin = createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({ type:'spki', format:'der' })).digest('base64')
const browser = await chromium.launch({ channel:process.env.PHRASESTAR_BROWSER ?? 'msedge',headless:true,
  args:['--ignore-certificate-errors-spki-list=' + pin] })
const rows = []
let stage = 'start'

async function session(mobile, actor = fixture) {
  const name = actor === fixture || studying ? (mobile ? 'mobile' : 'web') : 'reversal'
  const credentials = JSON.parse(readFileSync(join(root,'.runtime/local-accounts',actor + '.json'),'utf8'))
  verify(credentials.identifier.startsWith('lab-' + actor + '-') && credentials.identifier.endsWith('@local.invalid')
    && credentials.password?.length >= 20,'fixture')
  const origin = 'http://' + host + ':' + services[mobile ? 'mobile-h5-dev' : 'learner-web-dev'].port
  const theme = mobile ? 'high-contrast' : 'dark'
  const preview = appearance ? 'uiLocale=en-US&theme=' + theme : ''
  const path = studying ? (mobile ? '/#/pages/not-open/not-open?feature=rooms&localRoom=1' : '/world?localRoom=1')
    : mobile ? '/#/pages/not-open/not-open?feature=games&localGames=1' : '/world?localGames=1'
  const row = { name, errors:0, blocked:0, calls:[], growth:[], games:[], room:[] }
  rows.push(row)
  const context = await localBrowserContext(browser,origin,{
    viewport: mobile ? {width:390,height:844} : {width:1280,height:860},reducedMotion:'reduce',
  },() => row.blocked++)
  await context.route(api, route => {
    const req = route.request()
    const body = req.method() === 'POST' ? req.postDataJSON() : null
    if (req.url() === api && (['GET','OPTIONS'].includes(req.method()) || body &&
      Object.keys(body).every(key => ['action','sessionId','expectedSeq','responseToken','gameCode'].includes(key))))
      return route.continue()
    row.blocked++
    return route.abort()
  })
  await context.route(growthApi, route => {
    const req = route.request()
    const body = req.method() === 'POST' ? req.postDataJSON() : null
    if (req.url() === growthApi && (['GET','OPTIONS'].includes(req.method()) || body &&
      Object.keys(body).every(key => ['action','item','expectedRevision','awardId'].includes(key))
      && (body.action !== 'REVOKE' || actor === 'game-reversal')))
      return route.continue()
    row.blocked++
    return route.abort()
  })
  if (studying) await context.route(roomApi, route => {
    const req = route.request(), body = req.method() === 'POST' ? req.postDataJSON() : null
    if (req.url() === roomApi && (['GET','OPTIONS'].includes(req.method()) || body &&
      Object.keys(body).every(key=>['action','seatIndex','expectedSeatVersion','leaseId','leaseVersion','minutes',
        'focusId','expectedFocusVersion','presetCode','targetSeatIndex','targetSeatVersion'].includes(key))))
      return route.continue()
    row.blocked++
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(25000)
  page.on('pageerror', () => row.errors++)
  page.on('console', entry => {
    if (closed && entry.location().url === api && /Failed to load resource: .*404/.test(entry.text())) return
    if (entry.type() === 'error') row.errors++
  })
  page.on('response', response => {
    if (response.url() === api && response.request().method() !== 'OPTIONS')
      row.calls.push([response.request().method(),response.status()])
    if (response.url() === growthApi && response.request().method() !== 'OPTIONS')
      row.growth.push([response.request().method(),response.status()])
    if (response.url() === roomApi && response.request().method() !== 'OPTIONS')
      row.room.push([response.request().method(),response.status()])
  })
  stage = name + ' login'
  await page.goto(origin + (mobile ? '/#/pages/login/login' : '/login') + (preview ? '?' + preview : ''))
  const user = page.locator('input[name=identifier]:visible').first()
  await user.waitFor()
  verify(new URL(page.url()).origin === origin,'origin')
  await user.fill(credentials.identifier)
  await page.locator('input[name=password]:visible').first().fill(credentials.password)
  const [login] = await Promise.all([
    page.waitForResponse(r => r.url() === loginUrl && r.request().method() === 'POST'),
    page.locator(mobile ? '.login-submit' : 'button[type=submit]').first().click(),
  ])
  verify(login.ok(),'login')
  await page.waitForFunction(() => !location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  const lab = page.locator(studying ? '[data-study-room]' : '[data-local-games]')
  async function load() {
    stage = name + ' enter'
    await page.goto(origin + path + (preview ? '&' + preview : ''))
    await lab.waitFor()
    if (studying) {
      await lab.locator('[data-room-init],[data-room-seat],[data-room-retry]').first().waitFor()
      if (await lab.locator('[data-room-init]').count()) await lab.locator('[data-room-init]').click()
      await lab.locator('[data-room-seat]').first().waitFor()
    } else if (closed) await lab.locator('[data-game-retry]').waitFor()
    else await page.waitForFunction(() => !!document.querySelector('[data-round-state]')?.getAttribute('data-round-state'))
    verify(!await page.locator('vite-error-overlay').count(),'overlay')
  }
  async function shot(label) {
    const extra = await lab.evaluate(el => Math.max(0, el.scrollWidth - el.clientWidth,
      document.documentElement.scrollWidth - window.innerWidth))
    row.overflow = Math.max(row.overflow ?? 0, extra)
    const region = label === 'menu' ? lab.locator('.menu').first()
      : ['growth','revoked'].includes(label) ? lab.locator('[data-local-growth]') : lab
    // A tall element-only capture can overlap the sticky page bar. Preserve the real width.
    const viewport = page.viewportSize()
    const height = Math.ceil((await region.boundingBox()).height)
    if (height > viewport.height - 140) {
      await page.setViewportSize({width:viewport.width,height:height+720})
      await page.evaluate(()=>window.scrollTo(0,0))
    }
    await region.screenshot({ path:join(output,name + '-' + label + '.png'),animations:'disabled' })
    if (height > viewport.height - 140) await page.setViewportSize(viewport)
    if (extra > 1) row.excess = await lab.evaluate(el => {
      const box = el.getBoundingClientRect()
      return [...el.querySelectorAll('*')].filter(node => node.getBoundingClientRect().right > box.right + 1)
        .slice(0,6).map(node => [node.tagName, node.getAttribute('class'), node.getBoundingClientRect().right - box.right])
    })
    verify(extra <= 1,'overflow')
  }
  async function act(selector, state) {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === api && r.request().method() === 'POST'),lab.locator(selector).click(),
    ])
    verify(response.ok(),'write')
    await page.locator('[data-round-state="' + state + '"]').waitFor()
  }
  async function leave() {
    if (mobile) return act('[data-game-leave]','ABANDONED')
    await lab.locator('[data-game-leave]').click()
    await act('[data-game-quit]','ABANDONED')
  }
  await load()
  async function profile(selector) {
    const [reply] = await Promise.all([page.waitForResponse(r => r.url() === growthApi && r.request().method() === 'GET'),
      lab.locator(selector).click()])
    verify(reply.ok(),'growth read')
    const state = (await reply.json()).data
    await lab.locator('[data-growth-xp]').filter({ hasText: new RegExp('\\b' + state.xp + '\\b') }).waitFor()
    return state
  }
  return { page,row,lab,act,leave,shot,load,profile }
}

async function play() {
  const web = await session(false)
  if (await web.lab.locator('[data-game-leave]').count()) await web.leave()
  await web.shot('menu')
  stage = 'web pause'
  await web.act('[data-game-start="SENTENCE_TRAIN"]','RUNNING')
  await web.act('[data-game-pause]','PAUSED')
  const mobile = await session(true)
  stage = 'cross-device resume'
  await mobile.act('[data-game-resume]','RUNNING')
  await web.lab.locator('[data-game-refresh]').click()
  await web.page.locator('[data-round-state="RUNNING"]').waitFor()
  await web.leave()
  await mobile.lab.locator('[data-game-refresh]').click()
  await mobile.page.locator('[data-round-state="ABANDONED"]').waitFor()
  await mobile.shot('menu')
  for (const { row, lab, act, leave, shot } of [web,mobile]) {
    for (const code of gameCodes) {
      stage = row.name + ' ' + code + ' start'
      await act('[data-game-start="' + code + '"]','RUNNING')
      for (let i = 1; i <= 3; i++) {
        stage = row.name + ' ' + code + ' item ' + i
        if (i === 1) await shot(code)
        await solve(lab,code)
        await act('[data-game-submit]','FEEDBACK')
        await lab.locator('[data-game-feedback]').waitFor()
        await act('[data-game-next]',i === 3 ? 'FINISHED' : 'RUNNING')
      }
      stage = row.name + ' ' + code + ' settle'
      const result = await lab.locator('[data-game-result]').innerText()
      verify(/3\s*\/\s*3/u.test(result),'score')
      row.games.push(code)
      await act('[data-game-replay]','RUNNING')
      await leave()
    }
    verify(!row.blocked && !row.errors && row.calls.every(([,status]) => status >= 200 && status < 300),'health')
    row.passed = true
    console.log(JSON.stringify({ name:row.name, games:row.games.length, calls:row.calls.length, errors:row.errors }))
    if (row.name === 'web') {
      stage = 'mobile reload latest round'
      // The same synthetic player generates over 100 writes and readbacks, plus IAM and home requests.
      // Keep the two device passes in distinct gateway windows without changing any real rate limit.
      await wait(61000)
      await mobile.page.reload()
      await mobile.page.locator('[data-round-state="ABANDONED"]').waitFor()
      await mobile.page.waitForLoadState('networkidle')
    }
  }
  stage = 'mobile learning return'
  await mobile.lab.locator('[data-game-back]').click()
  await mobile.page.locator('.home-page:visible').first().waitFor()
  mobile.row.home = true
  stage = 'web learning return'
  await web.lab.locator('[data-game-back]').click()
  await web.page.waitForURL(/\/home(?:\?|$)/)
  await web.page.locator('.v2-home').waitFor()
  web.row.home = true
  for (const actor of [web,mobile]) verify(!actor.row.errors && !actor.row.blocked && actor.row.growth.every(([,code])=>code===200),'growth')
}

async function growth() {
  await prepare('game-reversal')
  const web = await session(false), phone = await session(true)
  const other = await session(true,'game-reversal')
  const refresh = '[data-growth-refresh]'
  const joinBoard = '[data-growth-board="join"]', leaveBoard = '[data-growth-board="leave"]'
  stage = 'web ownership'
  const start = await web.profile(refresh)
  verify(start.xp === 120 && start.level === 2 && start.awards.length === 4 && start.today.length === 4
    && start.badges.includes('ALL_FOUR'),'four daily awards')
  if (start.joined) await web.profile(leaveBoard)
  stage = 'web equip'
  if (start.outfit === 'PILOT') await web.profile('[data-equip="STARTER"]')
  if (start.room === 'ORBIT') await web.profile('[data-decorate="DESK"]')
  const pilot = await web.profile('[data-equip="PILOT"]')
  verify(pilot.outfit === 'PILOT','equip')
  const space = await web.profile('[data-decorate="ORBIT"]')
  verify(space.room === 'ORBIT','room')
  stage = 'mobile readback'
  await phone.page.reload()
  await phone.page.waitForLoadState('networkidle')
  const mirror = await phone.profile(refresh)
  verify(mirror.room === 'ORBIT' && mirror.outfit === 'PILOT' && mirror.xp === 120,'cross device')
  await phone.shot('growth')
  await web.shot('growth')
  stage = 'opt in'
  const joined = await phone.profile(joinBoard)
  verify(joined.joined && joined.ranking.some(r=>r.self && r.xp===120),'join')
  stage = 'second actor'
  if (await other.lab.locator('[data-game-leave]').count()) await other.leave()
  let peer = await other.profile(refresh)
  if (peer.joined) peer = await other.profile(leaveBoard)
  verify(!peer.joined && !peer.ranking.length,'private board')
  const first = await other.profile(joinBoard)
  verify(first.joined && first.ranking.some(r => r.self) &&
    first.ranking.every(r => Object.keys(r).sort().join(',') === 'alias,self,xp' && /^P-[A-F0-9]{12}$/.test(r.alias)),'anonymous ranking')
  const alias = first.ranking.find(r=>r.self).alias
  const shared = await web.profile(refresh)
  verify(shared.ranking.some(r=>r.alias===alias && !r.self),'second player')
  await other.profile(leaveBoard)
  verify(!(await web.profile(refresh)).ranking.some(r=>r.alias===alias),'exit hidden')
  await web.profile(leaveBoard)
  verify(!(await phone.profile(refresh)).joined,'exit all devices')
  stage = 'synthetic reversal'
  const code = 'WORD_MATCH'
  async function win() {
    await other.act('[data-game-start="' + code + '"]','RUNNING')
    for (let i=1; i<=3; i++) {
      await solve(other.lab,code)
      await other.act('[data-game-submit]','FEEDBACK')
      await other.act('[data-game-next]',i === 3 ? 'FINISHED' : 'RUNNING')
    }
    await other.page.waitForLoadState('networkidle')
  }
  await win()
  const earned = await other.profile(refresh)
  if (!earned.awards[0]?.revoked) {
    verify(earned.xp===30,'one award')
    await other.profile('[data-equip="RANGER"]')
    await other.profile('[data-decorate="GARDEN"]')
    const reversal = await other.profile('[data-reverse="WORD_MATCH"]')
    verify(reversal.xp===0 && reversal.outfit==='STARTER' && reversal.room==='DESK' && reversal.awards[0].revoked,'reversal')
    other.row.revoked = true
  }
  await win()
  const replay = await other.profile(refresh)
  verify(replay.xp===0 && replay.awards.length===1 && replay.awards[0].revoked,'reclaim blocked')
  verify((await web.profile(refresh)).xp===120,'owner unchanged')
  await other.shot('revoked')
  web.row.xp = start.xp
  web.row.privacy = phone.row.mirrored = other.row.reclaimBlocked = true
  for (const {row} of [web,phone,other]) {
    verify(!row.errors && !row.blocked && row.growth.every(([,code])=>code===200),'growth health')
    row.passed = true
  }
}

async function studyRoom() {
  await prepare('game-reversal')
  const web = await session(false), phone = await session(true,'game-reversal')
  const command = async (client,name,expected) => {
    stage = client.row.name + ' ' + name
    const [response] = await Promise.all([
      client.page.waitForResponse(r=>r.url()===roomApi && r.request().method()==='POST'),client.lab.locator(name).click(),
    ])
    verify(response.ok(),'rejected local room action')
    await client.lab.locator(expected).first().waitFor()
  }
  for (const client of [web,phone]) {
    if (await client.lab.locator('[data-room-leave]').count()) await command(client,'[data-room-leave]','[data-room-refresh]')
    await client.lab.locator('[data-seat="SELF"]').waitFor({state:'detached'})
    await client.shot('room')
  }
  const free = await web.lab.locator('[data-seat="FREE"]').evaluateAll(els => els.map(el => el.getAttribute('data-room-seat')))
  verify(free.length>=2,'seats')
  const first = '[data-room-seat="' + free.at(-1) + '"]', second = '[data-room-seat="' + free.at(-2) + '"]'
  await command(web,first,'[data-seat="SELF"]')
  await phone.lab.locator(first + '[data-seat="OCCUPIED"]').waitFor()
  await command(phone,second,'[data-seat="SELF"]')
  await web.lab.locator(second + '[data-seat="OCCUPIED"]').waitFor()
  await command(web,'[data-room-start="25"]','[data-focus="RUNNING"]')
  await wait(1800)
  await command(web,'[data-room-pause]','[data-focus="PAUSED"]')
  const paused = await web.lab.locator('[role=timer]').innerText()
  await web.page.reload()
  await web.lab.locator('[data-focus="PAUSED"]').waitFor()
  verify((await web.lab.locator('[role=timer]').innerText()) === paused,'pause not restored')
  await command(web,'[data-room-resume]','[data-focus="RUNNING"]')
  await command(phone,'[data-room-start="45"]','[data-focus="RUNNING"]')
  await web.lab.locator(second).click()
  await command(web,'[data-room-preset="CHEER_UP"]','[data-room-signal="CHEER_UP"]')
  await phone.lab.locator('[data-room-signal="CHEER_UP"]').waitFor()
  await command(phone,'[data-room-preset="CONGRATS"]','[data-room-signal="CONGRATS"]')
  await web.lab.locator('[data-room-signal="CONGRATS"]').waitFor()
  for (const client of [web,phone]) {
    await client.shot('focused')
    await command(client,'[data-room-finish]','[data-focus="COMPLETED"]')
    const elapsed = await client.lab.locator('[role=timer]').innerText()
    verify(elapsed !== '00:00','no qualified focus')
    client.row.elapsed = elapsed
    await command(client,'[data-room-leave]','[data-room-refresh]')
    await client.lab.locator('[data-seat="SELF"]').waitFor({state:'detached'})
    verify(!client.row.errors && !client.row.blocked && client.row.room.every(([,status])=>status===200),'health')
    client.row.passed = true
  }
}

try {
  if (appearance) {
    for (const mobile of [false,true]) {
      const { row,page,lab,shot } = await session(mobile)
      stage='appearance ' + row.name
      row.theme=await page.locator('html').getAttribute('data-theme')
      row.locale=await page.locator('html').getAttribute('lang')
      for (const width of mobile ? [320,390] : [820,1280]) {
        await page.setViewportSize({width,height:860})
        await page.waitForLoadState('networkidle')
        await shot('layout-' + width)
      }
      verify(row.theme === (mobile ? 'high-contrast' : 'dark') && row.locale === 'en-US','theme or locale')
      verify((await lab.innerText()).includes(studying ? 'Only seat status' : 'Sentence train'),'translated UI')
      verify(!row.errors && !row.blocked,'appearance health')
      row.passed = true
    }
    stage='appearance passed'
  } else if (studying) {
    await studyRoom()
    stage='room passed'
  } else if (closed) {
    for (const mobile of [false,true]) {
      const { lab,row,shot } = await session(mobile)
      verify(row.calls.length === 1 && row.calls[0][1] === 404 && !row.blocked && !row.errors, 'closed-state request')
      verify(!await lab.locator('[data-game-start]').count() && /尚未开启|unavailable/.test(await lab.innerText()),'closed rendering')
      await shot('unavailable')
      row.closed = true
    }
    stage = 'confirmed unavailable'
  } else if (process.argv.includes('--growth-only')) {
    await growth()
    stage = 'growth passed'
  } else {
    await play()
    stage = 'passed'
  }
} catch (error) {
  console.log(JSON.stringify({ stage,error:error.name,calls:rows.map(r=>r.calls.slice(-3)),growth:rows.map(r=>r.growth.slice(-3)),room:rows.map(r=>r.room.slice(-3)),errors:rows.map(r=>r.errors) }))
  process.exitCode = 1
} finally {
  await browser.close()
  writeFileSync(join(output,'summary.json'),JSON.stringify({stage,rows},null,2))
  console.log(output)
}
