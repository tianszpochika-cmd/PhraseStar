// L43-01. One dedicated, newly registered local player. Readback never plays.
// --prepare | --verify quest-<12 hex> | --readback quest-<12 hex>
import assert from 'node:assert/strict'
import { createHash,randomBytes,X509Certificate } from 'node:crypto'
import { existsSync,lstatSync,mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { gatewayOrigin,learnerOrigin,localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { localBrowserContext,loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { checkDocker,containers,docker,root,readJson,run,safeDirectory } from '../../../scripts/dev/windows/local.mjs'
import { buildCurriculum } from '../../../scripts/content/local-curriculum.mjs'

const [mode,name,...extra]=process.argv.slice(2)
const readOnly=mode==='--readback', prepare=mode==='--prepare'
assert(!extra.length && (prepare ? !name : (readOnly || mode==='--verify') && /^quest-[a-f0-9]{12}$/.test(name)))
const alias=name??'quest-'+randomBytes(6).toString('hex')
const accounts=join(root,'.runtime','local-accounts')
const output=mkdtempSync(join(tmpdir(),'game-missions-'))
const audit={mode,output,checks:[],posts:0,blocked:0,errors:0,warnings:0,failures:[]}
const url=gatewayOrigin+'/api/v1/games/local/'
const api=url+'rounds',growth=url+'growth'
const h5='http://127.0.0.1:'+readJson(join(root,'config/local-ports.json')).services['mobile-h5-dev'].port
const codes=['SENTENCE_TRAIN','WORD_MATCH','WORD_DEFENSE','WORD_PUZZLE']
const {lessons}=buildCurriculum()
const sentences=new Set(lessons.flatMap(u=>u.grammar.questions.map(q=>q.model.replace(/（[^）]*）/gu,'').trim().replace(/\s+/gu,' '))))
const dictionary=new Map(lessons.flatMap(lesson=>lesson.words.map(w=>[w.headword,w.meaningCn])))
const date=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10)
const base=date()
const first=Date.parse(base)/86400000%4
const expected=Array.from({length:3},(_,i)=>codes[(first+i)%4])
const reversed=expected[0]
let browser,owner,db,stage='prepare'
const read=path=>{
  const file=join(accounts,alias+path)
  const stat=lstatSync(file)
  assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink===1 && stat.size<4096)
  return readFileSync(file,'utf8').trim()
}
function credentials() {
  safeDirectory(accounts)
  const data=JSON.parse(read('.json'))
  assert(new RegExp('^lab-'+alias+'-[a-f0-9]{10}@local[.]invalid$').test(data.identifier)
    && data.identifier===read('.registered') && data.password.length>20)
  return data
}
function facts() {
  assert(/^[0-9a-f]{64}$/.test(owner))
  const sql="SELECT SUM(feature_key LIKE 'local-game-award:%'),SUM(feature_key LIKE 'local-game-revoke:%'),"
    +"SUM(feature_key LIKE 'local-game-award:"+base+":%'),SUM(feature_key='local-game-revoke:"+base+":"+reversed+"') "
    +"FROM gamification_feature_state WHERE SHA2(subject_id,256)='"+owner+"' "
    +"AND (feature_key LIKE 'local-game-award:%' OR feature_key LIKE 'local-game-revoke:%')"
  return docker('exec',db,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B gamification_service -e "$1"','--',sql)
    .split('\t').map(v=>v==='NULL'?0:Number(v))
}
async function identify() {
  checkDocker()
  const mysql=containers(['mysql']).mysql
  assert(mysql?.healthy)
  db=mysql.id
  credentials()
  const client=localClient()
  try {
    await client.start(alias)
    owner=createHash('sha256').update((await client.call('GET','/iam/principal/me')).principalId).digest('hex')
    const before=facts()
    assert(before[0]===before[2] && before[1]===before[3] && before[0]<=4 && before[1]<=1)
    if(readOnly) assert.deepEqual(before,[4,1,4,1])
  } finally { await client.finish() }
}
const bodyOf=async response=>{
  assert(response.ok())
  return (await response.json()).data
}
async function device(mobile) {
  const app=mobile?'h5':'web',origin=mobile?h5:learnerOrigin
  stage=app+' login'
  const context=await localBrowserContext(browser,origin,{viewport:mobile?{width:390,height:844}:{width:1280,height:860},
    hasTouch:mobile,reducedMotion:'reduce'},()=>audit.blocked++)
  if(!readOnly) for(const path of [api,growth]) {
    await context.route(path,route=>{
      const req=route.request()
      if(req.method()!=='POST') return route.fallback()
      const body=req.postDataJSON()
      const keys=Object.keys(body).sort().join(',')
      const permitted=path===growth
        ? body.action==='REVOKE' && body.awardId===base+':'+reversed && keys==='action,awardId,expectedRevision'
        : body.action==='START' ? codes.includes(body.gameCode) && keys==='action,gameCode'
        : body.action==='ANSWER' ? keys==='action,expectedSeq,responseToken,sessionId'
        : ['PAUSE','RESUME','ABANDON','NEXT'].includes(body.action) && keys==='action,expectedSeq,sessionId'
      if(!req.headers()['idempotency-key'] || !permitted) return route.fallback()
      audit.posts++
      return route.continue()
    })
  }
  const page=await context.newPage()
  page.setDefaultTimeout(45000)
  page.on('console',entry=>{
    if(entry.type()==='error') audit.errors++
    if(entry.type()==='warning') audit.warnings++
  })
  page.on('pageerror',()=>audit.errors++)
  page.on('response',r=>{ if(r.status()>=400) audit.failures.push({app,status:r.status(),method:r.request().method()}) })
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'))
  const input=page.locator('input[name=identifier]:visible').first()
  await input.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const auth=credentials()
  await input.fill(auth.identifier)
  await page.locator('input[name=password]:visible').first().fill(auth.password)
  const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert(signed.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  const path=origin+(mobile?'/#/pages/not-open/not-open?feature=games&localGames=1':'/world?localGames=1')
  const lab=page.locator('[data-local-games]:visible').first()
  const panel=lab.locator('[data-local-growth]:visible')
  const reply=(endpoint,method='GET')=>page.waitForResponse(r=>r.url()===endpoint && r.request().method()===method)
  async function load() {
    const [r]=await Promise.all([reply(api),page.url()===path?page.reload():page.goto(path)])
    const data=await bodyOf(r)
    await page.locator('[data-round-state="'+data.state+'"]:visible').first().waitFor()
    await page.waitForLoadState('networkidle')
    return data
  }
  async function command(selector,next) {
    const [r]=await Promise.all([reply(api,'POST'),lab.locator(selector+':visible').first().click()])
    const data=await bodyOf(r)
    assert.equal(data.state,next)
    await page.locator('[data-round-state="'+next+'"]:visible').first().waitFor()
    if(['RUNNING','PAUSED','FEEDBACK'].includes(next)) assert.equal(await panel.count(),0)
    return data
  }
  async function profile(change=false) {
    const selector=change?'[data-reverse="'+reversed+'"]':'[data-growth-refresh]'
    const [r]=await Promise.all([reply(growth),panel.locator(selector).click()])
    const data=await bodyOf(r)
    await panel.locator('[data-mission-day="'+base+'"]').waitFor()
    assert.equal(data.missions.policy,'LOCAL_GAME_TASKS_V1')
    assert.equal(data.missions.studyDay,base)
    assert.deepEqual(data.missions.daily.map(t=>t.gameCode),expected)
    return data
  }
  async function check(wins,undo,tag) {
    stage=app+' '+tag
    const model=await profile()
    const active=wins.filter(c=>!undo || c!==reversed)
    assert.equal(model.xp,30*active.length)
    assert.equal(model.activeDays,Number(active.length>0))
    assert.equal(model.thisWeek,model.xp)
    assert.equal(model.missions.weeklyTarget,3)
    // This new player has only game receipts. The course service must still
    // answer with its own authoritative balance after every local command.
    await panel.locator('[data-course-score="0"]').waitFor()
    assert.deepEqual([...model.today].sort(),active.toSorted())
    assert.equal(model.awards.length,wins.length)
    assert.equal(model.awards.filter(a=>a.revoked).length,+undo)
    for(const task of model.missions.daily) {
      const done=active.includes(task.gameCode)
      assert.equal(task.completed,done)
      const expectedState=done?'complete':undo && task.gameCode===reversed?'reversed':'open'
      await panel.locator('[data-task-game="'+task.gameCode+'"][data-task-state="'+expectedState+'"]').waitFor()
      assert.equal(await panel.locator('[data-start-mission="'+task.gameCode+'"]').count(),Number(expectedState==='open'))
    }
    const counts={FIRST:+!!active.length,ALL_FOUR:active.length,THREE_DAYS:+!!active.length}
    assert.equal(model.missions.achievements.length,3)
    for(const mark of model.missions.achievements) {
      assert.equal(mark.progress,counts[mark.code])
      assert.equal(mark.earned,mark.progress===mark.target)
      assert.equal(model.badges.includes(mark.code),mark.earned)
      const row=panel.locator('[data-achievement="'+mark.code+'"][data-earned="'+mark.earned+'"]')
      await row.waitFor()
      assert((await row.innerText()).includes(mark.progress+'/'+mark.target))
    }
    assert.equal(await panel.locator('[data-week-progress]').getAttribute('data-week-progress'),String(model.activeDays))
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1))
    audit.checks.push({app,tag,xp:model.xp,courseScore:0,completed:model.missions.daily.filter(t=>t.completed).length,
      activeDays:model.activeDays,badges:model.badges.length,undo})
    await panel.locator('[data-mission-day]').screenshot({path:join(output,app+'-'+tag+'.png'),animations:'disabled'})
  }
  return {app,page,lab,load,command,profile,check}
}

// Independent solver uses only visible choices and the same editorial source.
function orderSentence(tiles,words=[]) {
  if(!tiles.length) return sentences.has(words.join(' ')) ? words : undefined
  for(const [index,tile] of tiles.entries()) {
    const match=orderSentence(tiles.toSpliced(index,1),[...words,tile])
    if(match) return match
  }
}

async function solve(lab,code) {
  const buttons=lab.locator('[data-game-tile]')
  await buttons.first().waitFor()
  const tiles=(await buttons.allInnerTexts()).map(s=>s.trim().replace(/\s+/gu,' '))
  if(code==='WORD_MATCH') {
    const slots=lab.locator('[data-game-word]')
    const words=(await slots.allInnerTexts()).map(text=>text.trim().match(/^[a-z]+/u)?.[0])
    assert.equal(words.length,3)
    for(const [i,word] of words.entries()) {
      const j=tiles.indexOf(dictionary.get(word))
      assert(j>=0)
      await slots.nth(i).click()
      await buttons.nth(j).click()
    }
    return
  }
  let answer
  const key=values=>values.toSorted().join('|')
  if(code==='SENTENCE_TRAIN' && tiles.length<=5) answer=orderSentence(tiles)
  else {
    const gloss=(await lab.locator('[data-game-instruction]').innerText()).trim()
    if(code==='WORD_DEFENSE') answer=[tiles.find(t=>dictionary.get(t)===gloss)]
    else {
      const found=[...dictionary].find(([word,meaning])=>meaning===gloss && key([...word])===key(tiles))
      assert(found)
      answer=[...found[0]]
    }
  }
  assert(answer?.length)
  const used=new Set()
  for(const word of answer) {
    const slot=tiles.findIndex((tile,i)=>tile===word && !used.has(i))
    assert(slot>=0)
    used.add(slot)
    await buttons.nth(slot).click()
  }
}

async function win(device,code,task) {
  stage=device.app+' '+code+' start'
  const start=task?'data-start-mission':'data-game-start'
  const active=await device.command('['+start+'="'+code+'"]','RUNNING')
  assert.equal(active.gameCode,code)
  for(let i=0;i<3;i++) {
    stage=device.app+' '+code+' question '+(i+1)
    await solve(device.lab,code)
    await device.command('[data-game-submit]','FEEDBACK')
    await device.lab.locator('[data-game-feedback]').waitFor()
    const after=await device.command('[data-game-next]',i===2?'FINISHED':'RUNNING')
    if(i===2) assert(after.passed && after.correct===3)
  }
  await device.page.waitForLoadState('networkidle')
}

async function verify() {
  await identify()
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
    .export({type:'spki',format:'der'})).digest('base64')
  browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin]})
  const web=await device(false),phone=await device(true)
  const current=await web.load()
  if(readOnly) {
    await phone.load()
    await web.check(codes,true,'restored')
    await phone.check(codes,true,'restored')
    assert.equal(audit.posts,0)
    return
  }
  if(['RUNNING','PAUSED','FEEDBACK'].includes(current.state)) {
    stage='abandon interrupted round'
    await web.lab.locator('[data-game-leave]').click()
    await web.command('[data-game-quit]','ABANDONED')
  }
  const profile=await web.profile()
  assert.equal(profile.missions.studyDay,base)
  const wins=profile.awards.map(a=>a.gameCode)
  if(!wins.length) {
    await web.check([],false,'empty')
    stage='explicit start pause and cross-device resume'
    await web.command('[data-start-mission="'+reversed+'"]','RUNNING')
    await web.command('[data-game-pause]','PAUSED')
    assert.equal((await phone.load()).state,'PAUSED')
    await phone.command('[data-game-resume]','RUNNING')
    await phone.command('[data-game-leave]','ABANDONED')
    await web.load()
    await phone.check([],false,'abandoned')
    await web.check([],false,'abandoned')
  } else await phone.load()
  if(wins.length && !profile.awards.some(a=>a.revoked)) {
    await web.check(wins,false,'preexisting')
    await phone.check(wins,false,'preexisting')
  }
  const all=[...expected,codes.find(c=>!expected.includes(c))]
  for(const [i,code] of all.entries()) {
    if(wins.includes(code)) continue
    if(i===2 && !profile.awards.length) await wait(62000)
    const primary=i%2?phone:web,other=i%2?web:phone
    await win(primary,code,i<3)
    wins.push(code)
    await primary.check(wins,false,'win-'+(i+1))
    await other.load()
    await other.check(wins,false,'mirror-'+(i+1))
  }
  if(!profile.awards.some(a=>a.revoked)) {
    stage='reverse one'
    const changed=await phone.profile(true)
    assert.equal(changed.xp,90)
  }
  await web.load()
  await web.check(codes,true,'reversed')
  await phone.check(codes,true,'reversed')
  await wait(62000)
  await win(web,reversed,false)
  await web.check(codes,true,'replay')
  await phone.load()
  await phone.check(codes,true,'replay')
  assert.deepEqual(facts(),[4,1,4,1])
  assert.equal(base,date())
}
try {
  if(prepare) {
    assert(!existsSync(join(accounts,alias+'.json')) && !existsSync(join(accounts,alias+'.registered')))
    const first=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'15'],{timeout:180000}))
    assert(first.result==='PASS' && first.answered===10 && first.reviewed===10)
    audit.fixture=alias
  } else await verify()
  assert.equal(audit.errors+audit.warnings+audit.blocked+audit.failures.length,0)
  audit.result='PASS'
} catch(error) {
  audit.result='FAIL'
  audit.stage=stage
  audit.line=error.stack?.match(/local-growth-missions-browser[.]mjs:[0-9]+/)?.[0]
  audit.status=error.message.match(/HTTP (\d{3})$/)?.[1]
  audit.error=error.name
  if(typeof error.actual==='number' && typeof error.expected==='number') {
    audit.actual=error.actual
    audit.expected=error.expected
  }
  process.exitCode=1
} finally {
  await browser?.close()
  writeFileSync(join(output,'summary.json'),JSON.stringify(audit,null,2),{flag:'wx',mode:0o600})
  console.log(JSON.stringify(audit))
}
