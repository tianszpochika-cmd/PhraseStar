// L46-01. Owner-only text replies. The staff actor is not needed for readback.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync,lstatSync,mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { localBrowserContext,loginUrl,permittedRequest } from '../../../scripts/dev/local-browser-policy.mjs'
import { launch } from '../../../scripts/dev/local-skill-repair-browser.mjs'
import { gatewayOrigin,learnerOrigin } from '../../../scripts/dev/local-iam.mjs'
import { checkDocker,containers,root,run,readJson,safeDirectory } from '../../../scripts/dev/windows/local.mjs'
const [mode,alias,observer,...extra]=process.argv.slice(2)
const prepare=mode==='--prepare'
const verify=mode==='--verify'
const readback=mode==='--readback'
const race=['--race','--race-next','--race-retry'].includes(mode)
const raceReadback=['--race-readback','--race-next-readback','--race-retry-readback'].includes(mode)
const retry=mode.startsWith('--race-retry')
let replies=mode.startsWith('--race-next')?3:2
assert(!extra.length && (prepare ? !alias && !observer :
  /^inbox-[a-f0-9]{12}$/.test(alias) && (verify ? /^quest-[a-f0-9]{12}$/.test(observer) : (readback||race||raceReadback) && !observer)))
const user=alias??'inbox-'+randomBytes(6).toString('hex')
const dir=join(root,'.runtime','local-accounts')
const output=mkdtempSync(join(tmpdir(),'ticket-replies-'))
const audit={mode,output,user,checks:[],ack:0,blocked:0,errors:0,warnings:0,failures:[],expected404:0}
const ports=readJson(join(root,'config/local-ports.json'))
const h5='http://127.0.0.1:'+ports.services['mobile-h5-dev'].port
const id=s=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const question='本机合成工单。如何查看已完成的练习？'
const response='本机合成回复。请打开学习报告核对记录。'
const followup='本机补充回复。也可以打开月报核对日期。'
const third='本机再次补充。可以在日报里找到当天练习。'
const texts=[question,response,followup,third,'本机最后一次补充。请按日期查找对应的练习记录。',
  '本机复核。请按学习日期选择对应记录。','本机读回。可以从学习报告返回今日计划。']
let later=texts[replies]
const draft='尚未发送的合成草稿。'
const tickets='/support/tickets'
const list=tickets+'?pageSize=20'
const api=gatewayOrigin+'/api/v1'
const learner=localClient()
let browser,ticket,conversation,files,latest,db,stage='prepare'

function credentials(name) {
  safeDirectory(dir)
  assert(['editor',user,observer].includes(name))
  function read(suffix) {
    const path=join(dir,name+suffix)
    const f=lstatSync(path)
    assert(f.isFile() && !f.isSymbolicLink() && f.nlink===1 && f.size<4096)
    return readFileSync(path,'utf8').trim()
  }
  const data=JSON.parse(read('.json'))
  assert(new RegExp('^lab-'+name+'-[a-f0-9]{10}@local[.]invalid$').test(data.identifier)
    && read('.registered')===data.identifier && data.password.length>20)
  return data
}

async function provision() {
  assert(!existsSync(join(dir,user+'.json')) && !existsSync(join(dir,user+'.registered')))
  const first=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',user,'5'],{timeout:180000}))
  assert(first.result==='PASS' && first.answered===10 && first.reviewed===10)
  credentials(user)
  await learner.start(user)
  const result=await learner.call('POST','/support/text-tickets',
    {categoryCode:'LEARNING_DATA',message:question},[200,201,202],'inbox-owner-'+user)
  assert(id(result.ticketId))
  const {items}=await learner.call('GET',list)
  assert(items.length===1 && items[0].ticketId===result.ticketId && items[0].unreadReplies===0 && !items[0].latestReplyId)
  audit.checks.push({owner:'fresh',tickets:1,unread:0})
}

async function row() {
  const {items}=await learner.call('GET',list)
  assert(items.length===1 && id(items[0].ticketId) && (!ticket || ticket===items[0].ticketId))
  assert(!JSON.stringify(items).includes(question) && !JSON.stringify(items).includes(response))
  return items[0]
}
async function check(n,total=1) {
  const summary=await row()
  assert.equal(summary.unreadReplies,n)
  if(n) assert.equal(summary.latestReplyId,latest)
  else assert(!Object.hasOwn(summary,'latestReplyId'))
  const panel=await learner.call('GET',files)
  assert.deepEqual(panel.files,[])
  assert.equal(panel.unreadReplies,n)
  assert.equal(panel.latestReplyId,summary.latestReplyId)
  const sql="SELECT (SELECT COUNT(*) FROM support_ticket_message WHERE ticket_id='"+ticket+"' AND author_type='SUPPORT_AGENT'),"
    +"COUNT(*),COALESCE(SUM(operation='ACK' AND state='READ'),0) FROM support_local_command WHERE ticket_id='"+ticket+"'"
  const result=run('docker',['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B admin_ops_service'],{input:sql+';'})
  const commands=retry && total>2 && !n?3:total-n
  assert.deepEqual(result.trim().split('\t').map(Number),[total,commands,commands])
  audit.checks.push({db:true,staffReplies:total,commands,unread:n,files:0})
}
async function staffReply(index=1) {
  stage='staff reply'
  credentials('editor')
  const agent=localClient()
  try {
    await agent.start('editor')
    const message=index===1?response:later
    const post=()=>agent.call('POST','/admin/ops/tickets/'+ticket+'/conversation',
      {message},[200,201,202],(['','support-reply-','support-followup-','support-latest-','support-final-'][index]??'support-note-'+index+'-')+ticket)
    const original=await post()
    assert.equal(original.messages.length,index+1)
    assert.deepEqual((await post()).messages,original.messages)
    assert(original.messages[index].author==='SUPPORT_AGENT' && original.messages[index].body===message)
    audit.checks.push({staff:'one new reply after replay',total:index})
    return original.messages[index].messageId
  } finally { await agent.finish() }
}
async function runInbox() {
  checkDocker()
  db=containers(['mysql']).mysql
  assert(db?.healthy)
  stage='owner list'
  credentials(user)
  await learner.start(user)
  const before=await row()
  ticket=before.ticketId
  conversation=tickets+'/'+ticket+'/conversation'
  files=tickets+'/'+ticket+'/local-files'
  const initial=await learner.call('GET',conversation)
  assert(initial.messages[0]?.body===question)
  if(race||raceReadback) {
    if(retry) {
      replies=initial.messages.length-Number(raceReadback)
      assert(replies>=4 && replies<texts.length)
      later=texts[replies]
      assert.deepEqual(initial.messages.map(m=>m.body),texts.slice(0,initial.messages.length))
    }
    assert(initial.messages[1].body===response && initial.messages[1].author==='SUPPORT_AGENT')
    assert.equal(initial.messages.length,race?replies:replies+1)
    if(replies>=3) assert(initial.messages[2].body===followup)
    if(retry) {
      assert(initial.messages[3].body===third)
      latest=initial.messages.at(-1).messageId
    }
    if(raceReadback) assert(initial.messages[replies].body===later)
    await check(race && retry?replies-3:0,race?replies-1:replies)
    browser=await launch()
    const web=await device(false),mobile=await device(true)
    if(race) {
      await web.compose()
      await mobile.compose()
      latest=await staffReply(replies)
      assert(id(latest))
      await check(retry?replies-2:1,replies)
      await web.lateReply(false)
      await check(retry?replies-2:1,replies)
      await mobile.lateReply(true)
      assert.equal(audit.ack,1)
      const after=await learner.call('GET',conversation)
      assert.equal(after.messages.length,replies+1)
    } else assert.equal(audit.ack,0)
    await check(0,replies)
    await web.read(false)
    await mobile.read(false)
    return
  }
  assert(initial.messages.length<=2)
  if(verify) {
    stage='other owner'
    credentials(observer)
    const other=localClient()
    try {
      await other.start(observer)
      assert(!(await other.call('GET',list)).items.some(t=>t.ticketId===ticket))
      await other.call('GET',conversation,undefined,[404])
      await other.call('GET',files,undefined,[404])
      audit.checks.push({other:'no listing, conversation and replies return 404'})
    } finally { await other.finish() }
    if(initial.messages.length===1) {
      assert(before.unreadReplies===0 && !before.latestReplyId)
      await staffReply()
    }
  }
  const messages=(await learner.call('GET',conversation)).messages
  assert(messages.length===2 && messages[1].body===response && messages[1].author==='SUPPORT_AGENT')
  latest=messages[1].messageId
  assert(id(latest))
  stage='unread boundary'
  const unread=(await row()).unreadReplies
  assert([0,1].includes(unread))
  if(readback) assert.equal(unread,0)
  await check(unread)
  browser=await launch()
  const web=await device(false), mobile=await device(true)
  if(unread) {
    await web.read(true)
    await mobile.read(true)
    await web.inspect(false)
    await check(1)
    await mobile.inspect(true)
    assert.equal(audit.ack,1)
  } else assert.equal(audit.ack,0)
  await check(0)
  await web.read(false)
  await mobile.read(false)
  if(readback) assert.equal(audit.ack,0)
}

async function device(mobile) {
  const origin=mobile?h5:learnerOrigin,app=mobile?'h5':'web'
  const optional=mobile?[api+'/iam/account-deletions/current',api+'/privacy/exports/current']:[]
  stage=app+' login'
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1280,height:864},
    hasTouch:mobile,reducedMotion:'reduce'},()=>audit.blocked++)
  if((verify||race) && mobile) await context.route(api+files,route=>{
    const req=route.request()
    if(!audit.ack && req.method()==='POST' && req.headers()['idempotency-key']) {
      const body=req.postDataJSON()
      if(body.action==='ACK' && body.replyId===latest && Object.keys(body).length===2) {
        audit.ack++
        return route.continue()
      }
    }
    return route.fallback()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(35000)
  let fileReads=0
  page.on('pageerror',()=>audit.errors++)
  page.on('console',entry=>{
    if(entry.type()==='error' && !(optional.includes(entry.location().url) && /404/.test(entry.text()))) audit.errors++
    if(entry.type()==='warning') audit.warnings++
  })
  page.on('response',r=>{
    if(r.url()===api+files && r.request().method()==='GET') fileReads++
    if(optional.includes(r.url()) && r.request().method()==='GET' && r.status()===404) audit.expected404++
    else if(r.status()>=400) audit.failures.push({app,status:r.status(),path:new URL(r.url()).pathname.replace(/[a-f0-9-]{20,}/g,':id')})
  })
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'))
  const field=page.locator('input[name=identifier]:visible').first()
  await field.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const data=credentials(user)
  await field.fill(data.identifier)
  await page.locator('input[name=password]:visible').first().fill(data.password)
  const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert(signed.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  const panel=page.locator('[data-local-replies]:visible').first()
  const inbox=origin+(mobile?'/#/pages/settings/settings':'/messages')
  const see=(path,method='GET')=>page.waitForResponse(r=>r.url()===api+path && r.request().method()===method)
  const shot=async(target,tag)=>{
    await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    assert(await target.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1))
    await target.screenshot({path:join(output,app+'-'+tag+'.png'),animations:'disabled'})
  }
  async function read(unread) {
    stage=app+(unread?' unread entry':' cleared entry')
    const [r]=await Promise.all([see(list),page.goto(inbox)])
    assert(r.ok())
    const item=(await r.json()).data.items[0]
    assert(item.ticketId===ticket && item.unreadReplies===+unread)
    await panel.locator(unread?'[data-open-reply]':'[data-reply-empty]').waitFor()
    await page.waitForLoadState('networkidle')
    const rendered=await panel.innerText()
    assert(!rendered.includes(question) && !rendered.includes(response))
    if(unread) assert(rendered.includes(ticket.slice(0,8)) && /1\b/.test(rendered))
    assert.equal(await panel.locator('[data-reply-ticket]').count(),+unread)
    await shot(panel,unread?'unread':'clear')
    audit.checks.push({app,entry:true,unread:+unread})
  }
  async function inspect(mark) {
    stage=app+' reply link'
    const [conversationResponse]=await Promise.all([see(conversation),panel.locator('[data-open-reply]').click()])
    assert(conversationResponse.ok())
    const details=page.locator('[data-support-conversation]:visible').first()
    await details.getByText(response,{exact:true}).waitFor()
    assert.equal(fileReads,0)
    if(!mobile) await page.locator('[data-ticket-reply-count]').waitFor()
    stage=app+' explicit receipt panel'
    const [r]=await Promise.all([see(files),details.locator('[data-open-files]').click()])
    assert.equal((await r.json()).data.latestReplyId,latest)
    await details.locator('[data-unread-replies]').waitFor()
    await shot(details.locator('[data-local-ticket]'),'detail')
    if(mark) {
      stage=app+' acknowledge'
      const [post,next]=await Promise.all([see(files,'POST'),see(files),details.locator('[data-ack-replies]').click()])
      assert(post.ok() && next.ok())
      assert.equal((await next.json()).data.unreadReplies,0)
      await details.locator('[data-unread-replies]').waitFor({state:'detached'})
      await details.locator('[data-empty-files]').waitFor()
    }
    audit.checks.push({app,detail:true,explicitAck:mark})
  }
  const thread=page.locator('[data-support-conversation]:visible').first()
  const composer=thread.locator('textarea:visible').first()
  async function compose() {
    stage=app+' open conversation with a draft'
    const target=origin+(mobile?'/#/pages/support/support':'/support')+'?reply='+ticket
    await Promise.all([see(conversation),page.goto(target)])
    await thread.getByText(response,{exact:true}).waitFor()
    await Promise.all([see(files),thread.locator('[data-open-files]').click()])
    await thread.locator('[data-empty-files]').waitFor()
    assert.equal(await thread.locator('[data-ack-replies]').count(),Number(retry))
    await composer.fill(draft)
    assert.equal(await composer.inputValue(),draft)
  }
  async function lateReply(mark) {
    stage=app+' stale conversation'
    await Promise.all([see(files),thread.locator('[data-refresh-files]').click()])
    const reload=thread.locator('[data-refresh-thread]')
    await reload.waitFor()
    assert((await reload.innerText()).includes('刷新会话'))
    assert((await thread.locator('[data-unread-replies]').innerText()).includes('有新回复'))
    assert.equal(await thread.getByText(later,{exact:true}).count(),0)
    assert.equal(await thread.locator('[data-ack-replies]').count(),0)
    assert.equal(await composer.inputValue(),draft)
    assert.equal(audit.ack,0)
    await shot(thread.locator('[data-unread-replies]'),'stale')
    stage=app+' refresh interrupted conversation'
    // Hold one genuine GET before sending it. During a slow request both
    // clients must preserve the draft and keep the new receipt unavailable.
    let onStart
    const reached=new Promise(resolve=>{onStart=resolve})
    await page.route(api+conversation,async route=>{
      const req=route.request()
      if(req.method()!=='GET'||req.url()!==api+conversation||!permittedRequest(req,origin)) return route.fallback()
      onStart(true)
      await page.waitForTimeout(1200)
      await route.continue()
    })
    const refreshed=see(conversation)
    await reload.click()
    const pending=await Promise.race([reached,page.waitForTimeout(6000)])
    const draftBefore=await composer.inputValue()
    const blockedBefore=await thread.locator('[data-ack-replies]').count()
    assert((await refreshed).ok())
    assert.equal(pending,true)
    assert.equal(blockedBefore,0)
    assert.equal(draftBefore,draft)
    await thread.getByText(later,{exact:true}).waitFor()
    const acknowledge=thread.locator('[data-ack-replies]')
    await acknowledge.waitFor()
    assert((await acknowledge.innerText()).includes('标为已读'))
    assert.equal(await composer.inputValue(),draft)
    assert.equal(audit.ack,0)
    await shot(thread.locator('[data-unread-replies]'),'confirmed')
    if(mark) {
      const [post]=await Promise.all([see(files,'POST'),see(files),acknowledge.click()])
      assert(post.ok())
      await thread.locator('[data-unread-replies]').waitFor({state:'detached'})
      assert.equal(await composer.inputValue(),draft)
    }
    audit.checks.push({app,draftIntact:true,ackBeforeBody:false,explicitAck:mark})
  }
  return {read,inspect,compose,lateReply}
}

try {
  if(prepare) await provision()
  else await runInbox()
  assert.equal(audit.blocked+audit.errors+audit.failures.length+audit.warnings,0)
  audit.result='PASS'
} catch(error) {
  audit.stage=stage
  audit.line=error.stack?.match(/local-ticket-replies-browser[.]mjs:[0-9]+/)?.[0]
  audit.status=error.message.match(/HTTP (\d{3})$/)?.[1]
  audit.error=error.name
  audit.result='FAIL'
  process.exitCode=1
} finally {
  await browser?.close()
  await learner.finish()
  writeFileSync(join(output,'summary.json'),JSON.stringify(audit,null,2),{flag:'wx',mode:0o600})
  console.log(JSON.stringify(audit))
}
