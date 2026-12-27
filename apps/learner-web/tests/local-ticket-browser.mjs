// L17-03. Owner upload, staff preview and reply, cross-device read receipt and revocation.
// Dedicated fixtures only; all file contents are synthetic and created in memory.
import assert from 'node:assert/strict'
import { createHash,randomUUID,X509Certificate } from 'node:crypto'
import { chromium } from 'playwright'
import { lstatSync,mkdtempSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { localBrowserContext,loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { gatewayOrigin,localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { checkDocker,containers,root,run,readJson,safeDirectory } from '../../../scripts/dev/windows/local.mjs'
assert.deepEqual(process.argv.slice(2),['--verify'])
checkDocker()
const db = containers(['mysql']).mysql
assert.ok(db?.healthy)
const sql = (schema,input) => run('docker',['exec','-i',db.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 ' + schema],{input})
const {host,services} = readJson(join(root,'config/local-ports.json'))
assert.equal(host,'127.0.0.1')
const data = 'Synthetic support sample\n请核对模拟练习后的统计。'
const payload = {action:'ADD',synthetic:true,mime:'text/plain',text:data}
const learner = localClient(), other = localClient(), agent = localClient()
const output = mkdtempSync(join(tmpdir(),'phrasestar-ticket-'))
const counters = {errors:0,warnings:0,blocked:0,uploaded:0}
let stage = 'setup',ticket,browser,owner,staff
const failures = []
const digest = text => createHash('sha256').update(text).digest('hex')
const check = (ok,reason) => {if (!ok) throw new Error(reason)}
function credentials(alias) {
  assert.ok(['shop-lab','shop-lab-b','editor'].includes(alias))
  const dir = join(root,'.runtime','local-accounts')
  safeDirectory(dir)
  const read = suffix => {
    const source = join(dir,alias + suffix)
    const file = lstatSync(source)
    assert.ok(file.isFile() && file.nlink === 1 && file.size < 4096)
    return readFileSync(source,'utf8')
  }
  const {identifier,password} = JSON.parse(read('.json'))
  assert.ok(new RegExp('^lab-' + alias + '-[0-9a-f]{10}@local[.]invalid$').test(identifier)
    && read('.registered') === identifier && typeof password === 'string' && password.length > 20)
  return {identifier,password}
}

const api = path => gatewayOrigin + '/api/v1' + path
const match = (path,method) => response => response.url() === api(path) && response.request().method() === method
async function observe(page,path,method,trigger) {
  const [reply] = await Promise.all([page.waitForResponse(match(path,method)),trigger()])
  check(reply.ok(),'HTTP ' + reply.status())
  const body = await reply.json()
  return body.data
}
async function open(app) {
  stage = app + '-login'
  const mobile = app === 'h5', admin = app === 'admin'
  const key = mobile ? 'mobile-h5-dev' : admin ? 'admin-web-dev' : 'learner-web-dev'
  const origin = 'http://' + host + ':' + services[key].port
  const context = await localBrowserContext(browser,origin,{viewport: mobile ? {width:390,height:844}:{width:1360,height:900},
    hasTouch:mobile,reducedMotion:'reduce'},() => counters.blocked++)
  await context.route('**/*',route => {
    const request = route.request()
    const allowed = admin ? staff + '/conversation' : owner + '/local-files'
    if (request.method() === 'POST' && request.url() === api(allowed)
      && !/password|identifier|token|owner|cookie|tenant/i.test(request.postData() ?? '')) return route.continue()
    return route.fallback()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(26000)
  page.on('pageerror',() => counters.errors++)
  page.on('console',entry => {
    if (entry.type() === 'error') counters.errors++
    if (entry.type() === 'warning') counters.warnings++
  })
  page.on('response',reply => {
    if (reply.status() >= 400 && failures.length < 12) {
      const path = new URL(reply.url()).pathname.replace(/\/[a-z0-9_.:-]{20,}/gi,'/:id')
      failures.push({status:reply.status(),app,path})
    }
  })
  await page.goto(origin + (mobile ? '/#/pages/login/login' : '/login'),{waitUntil:'domcontentloaded'})
  const field = page.locator('input[name=identifier]:visible').first()
  await field.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password} = credentials(admin?'editor':'shop-lab')
  await field.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [login] = await Promise.all([page.waitForResponse(reply => reply.url()===loginUrl && reply.request().method()==='POST'),
    page.locator(mobile ? '.login-submit' : 'button[type=submit]').first().click()])
  assert.ok(login.ok())
  await page.waitForFunction(() => !location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage = app + '-open'
  await page.goto(origin + (mobile ? '/#/pages/support/support' : '/support'),{waitUntil:'domcontentloaded'})
  if (mobile) await page.locator('[data-ticket-id="' + ticket + '"]').click()
  else {
    if (admin) {
      const filter = page.locator('.support-list .list-toolbar input').first()
      await filter.fill(ticket)
    }
    await page.locator('button').filter({hasText:ticket}).first().click()
  }
  const path = (admin ? staff : owner) + '/local-files'
  const info = await observe(page,path,'GET',() => page.locator('[data-open-files]').first().click())
  assert.ok(page.url().includes('support') && (await page.title()).trim())
  assert.equal(await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(),0)
  return {page,info,path}
}

async function shot(page,name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  const panel = page.locator('[data-local-ticket]').first()
  await panel.evaluate(node => node.scrollIntoView({block:'center',behavior:'instant'}))
  await panel.screenshot({path:join(output,name + '.png'),animations:'disabled'})
}
async function choose(page,name,buffer) {
  const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-pick-file]').first().click()])
  await picker.setFiles({name,mimeType:'text/plain',buffer})
}
async function change(device,selector) {
  const {page,path} = device
  const [receipt,view] = await Promise.all([page.waitForResponse(match(path,'POST')).then(reply => {
    assert.equal(reply.status(),200)
    return reply
  }),page.waitForResponse(match(path,'GET')),
    page.locator(selector).first().click()])
  assert.equal(view.status(),200)
  return {receipt:(await receipt.json()).data,data:(await view.json()).data}
}

try {
  for (const [client,name] of [[learner,'shop-lab'],[other,'shop-lab-b'],[agent,'editor']]) {
    credentials(name)
    await client.start(name)
  }
  stage='ticket'
  const item = await learner.call('POST','/support/text-tickets',
    {categoryCode:'LEARNING_DATA',message:'本机合成测试。练习完成后在哪里查看记录？'},[200,201,202],randomUUID())
  ticket = item.ticketId
  assert.ok(/^[a-f0-9-]{36}$/.test(ticket))
  owner = '/support/tickets/' + ticket
  staff = '/admin/ops/tickets/' + ticket
  const path = owner + '/local-files'
  stage='policy'
  await other.call('GET',path,undefined,[404])
  await other.call('POST',path,payload,[404])
  await learner.call('GET',staff + '/local-files',undefined,[403])
  await learner.call('POST',path,{...payload,mime:'image/svg+xml'},[400])
  await learner.call('POST',path,{...payload,text:'字'.repeat(342)},[422])
  await learner.call('POST',path,{...payload,text:'<script>test</script>'},[422])
  const cert = new X509Certificate(localCertificate())
  const pin = createHash('sha256').update(cert.publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser = await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list=' + pin]})
  const web = await open('web')
  assert.deepEqual(web.info.files,[])
  stage='upload'
  await choose(web.page,'sample.txt',Buffer.from([0xff,0xf0]))
  await web.page.locator('[data-ticket-file-error]').waitFor()
  await choose(web.page,'local-sample.txt',Buffer.from(data))
  await web.page.locator('[data-local-preview]').waitFor()
  await shot(web.page,'web-preview')
  const added = await change(web,'[data-upload-file]')
  assert.equal(added.data.files[0].text,data)
  counters.uploaded++
  const key = randomUUID()
  const second = await learner.call('POST',path,{...payload,text:'Second synthetic sample.'},[200],key)
  assert.deepEqual(await learner.call('POST',path,{...payload,text:'Second synthetic sample.'},[200],key),second)
  await learner.call('POST',path,payload,[409],key)
  await learner.call('POST',path,payload,[409])
  counters.uploaded++
  assert.equal(+sql('media_service',"SELECT COUNT(*) FROM media_local_support_object WHERE ticket_id='" + ticket +
    "' AND body_bytes IS NOT NULL AND revoked_at IS NULL;"),2)
  await web.page.context().close()

  const admin = await open('admin')
  stage='staff-preview'
  assert.equal(admin.info.files.length,2)
  assert.ok(admin.info.files.some(file => file.text === data))
  assert.ok(!admin.info.canAttach)
  await shot(admin.page,'staff-preview')
  const reply = admin.page.locator('textarea[aria-label="回复学员"]')
  const message = '本机演练。请在学习报告查看今天的记录。'
  await reply.fill(message)
  const [sent] = await Promise.all([
    admin.page.waitForResponse(match(staff + '/conversation','POST')),
    admin.page.getByRole('button',{name:'发送回复'}).first().click()
  ])
  assert.ok(sent.ok())
  const replyKey = await sent.request().headerValue('Idempotency-Key')
  assert.ok(/^support-reply-[a-f0-9-]{36}$/.test(replyKey))
  const duplicate = await agent.call('POST',staff + '/conversation',{message},[200,201,202],replyKey)
  assert.equal(duplicate.messages.length,2)
  assert.equal(+sql('admin_ops_service',"SELECT COUNT(*) FROM support_ticket_message WHERE ticket_id='" + ticket +
    "' AND author_type='SUPPORT_AGENT';"),1)

  const h5 = await open('h5')
  stage='reply-reminder'
  assert.equal(h5.info.unreadReplies,1)
  await h5.page.locator('[data-unread-replies]').waitFor()
  await shot(h5.page,'h5-reminder')
  const acknowledged = await change(h5,'[data-ack-replies]')
  assert.equal(acknowledged.data.unreadReplies,0)
  assert.equal((await learner.call('GET',path)).unreadReplies,0)
  stage='revoke'
  const removed = await change(h5,'[data-revoke-file]')
  assert.equal(removed.data.files.length,1)
  assert.equal((await change(h5,'[data-revoke-file]')).data.files.length,0)
  const final = await observe(admin.page,admin.path,'GET',() => admin.page.locator('[data-refresh-files]').click())
  assert.equal(final.files.length,0)
  await admin.page.locator('[data-empty-files]').waitFor()
  assert.equal(await admin.page.locator('[data-ticket-preview]').count(),0)
  assert.equal(+sql('media_service',"SELECT COUNT(*) FROM media_local_support_object WHERE ticket_id='" + ticket +
    "' AND body_bytes IS NULL AND revoked_at IS NOT NULL;"),2)
  assert.equal(+sql('admin_ops_service',"SELECT COUNT(*) FROM support_local_command WHERE ticket_id='" + ticket +
    "' AND operation='ACK' AND state='READ';"),1)
  await admin.page.getByRole('dialog').getByRole('button',{name:/Close|关闭/}).first().click()
  await admin.page.locator('[data-local-ticket]').waitFor({state:'detached'})
  assert.equal(counters.errors,0)
  assert.equal(counters.blocked,0)
  console.log(JSON.stringify({result:'PASS',scope:'LOCAL_TEXT_ONLY',ticket:digest(ticket).slice(0,12),
    staffRead:true,wrongOwner:404,tombstones:2,repliesAfterReplay:1,unreadAfterAck:0,output,...counters}))
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',stage,output,...counters,failures,
    last:{learner:learner.calls.at(-1)?.status,other:other.calls.at(-1)?.status,staff:agent.calls.at(-1)?.status},
    error:error.name,line:error.stack?.split('\n').find(line => line.includes('local-ticket-browser.mjs:'))}))
  process.exitCode=1
} finally {
  if (browser) await browser.close()
  const cleanup = await Promise.allSettled([learner.finish(),other.finish(),agent.finish()])
  if (cleanup.some(result => result.status==='rejected')) process.exitCode=1
}
