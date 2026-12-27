// L17-01/02. Only the dedicated, pre-registered fixture accounts and localhost sandbox routes.
// No callback, price, provider credential or external transaction is supplied by the browser.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createHash,randomUUID,X509Certificate } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { lstatSync, mkdtempSync, readFileSync } from 'node:fs'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { localBrowserContext,loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { gatewayOrigin, learnerOrigin,localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { checkDocker,containers,readJson,root,run,safeDirectory } from '../../../scripts/dev/windows/local.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
checkDocker()
const mysql = containers(['mysql']).mysql
assert.ok(mysql?.healthy)
const {host,services} = readJson(join(root,'config/local-ports.json'))
assert.equal(host,'127.0.0.1')
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
const origins = {admin:'http://' + host + ':' + services['admin-web-dev'].port,
  web:learnerOrigin,h5:'http://' + host + ':' + services['mobile-h5-dev'].port}
const member = '/commerce/local-sandbox', staff = '/admin/commerce/local-sandbox'
const pathOf = admin => gatewayOrigin + '/api/v1' + (admin ? staff : member)
const db = input => run('docker',['exec','-i',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 commerce_service'],{input})
const sandbox = "tenant_id='platform-local-sandbox'"
const counts = {posts:0,errors:0,warnings:0,blocked:0}
const failures = []
let stage = 'preflight'
const output = mkdtempSync(join(tmpdir(),'local-commerce-'))
const left = localClient(), right = localClient(), manager = localClient()
let browser

function credentials(alias) {
  assert.ok(['shop-lab','shop-lab-b','shop-staff'].includes(alias))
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

function response(admin,method) {
  return r => r.url() === pathOf(admin) && r.request().method() === method
}
async function getData(reply) {
  assert.equal(reply.status(),200)
  const data = (await reply.json()).data
  assert.equal(data.scope,'LOCAL_SANDBOX_ONLY')
  assert.ok(!Object.hasOwn(data,'activationCode') && !JSON.stringify(data).match(/EF-[A-F0-9]{36}/))
  return data
}
async function open(app) {
  stage = app + '-login'
  const origin = origins[app], admin = app === 'admin', h5 = app === 'h5'
  const context = await localBrowserContext(browser,origin,{
    viewport:h5 ? {width:390,height:844} : {width:1360,height:900},hasTouch:h5,reducedMotion:'reduce',
  },() => counts.blocked++)
  await context.route('**/*',route => {
    const request = route.request()
    if (request.method() === 'POST' && request.url() === pathOf(admin)
        && !/secret|password|provider|amountMinor|signature|token|identifier|tenantId/i.test(request.postData() ?? '')) {
      counts.posts++
      return route.continue()
    }
    return route.fallback()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(23000)
  page.on('pageerror',() => counts.errors++)
  page.on('console',entry => {
    if (entry.type() === 'error') counts.errors++
    if (entry.type() === 'warning') counts.warnings++
  })
  page.on('response',reply => {
    const url = new URL(reply.url())
    if (reply.status() >= 400 && failures.length < 10 && [gatewayOrigin,origin].includes(url.origin)) {
      failures.push({status:reply.status(),app,path:url.pathname.replace(/\/[a-z0-9_.:-]{20,}/gi,'/:id')})
    }
  })
  await page.goto(origin + (h5 ? '/#/pages/login/login' : '/login'),{waitUntil:'domcontentloaded'})
  const field = page.locator('input[name=identifier]:visible').first()
  await field.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password} = credentials(admin ? 'shop-staff' : 'shop-lab')
  await field.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [signed] = await Promise.all([page.waitForResponse(r => r.url() === loginUrl && r.request().method() === 'POST'),
    page.locator(h5 ? '.login-submit' : 'button[type=submit]').first().click()])
  assert.ok(signed.ok())
  await page.waitForFunction(() => !location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage = app + '-membership'
  const target = origin + (h5 ? '/#/pages/not-open/not-open?feature=membership&localCommerce=1' : '/commerce?localCommerce=1')
  const [loaded] = await Promise.all([page.waitForResponse(response(admin,'GET')),page.goto(target,{waitUntil:'domcontentloaded'})])
  const data = await getData(loaded)
  await page.locator(admin ? '[data-local-commerce]' : '[data-local-membership]').waitFor()
  assert.ok(page.url().includes('localCommerce=1') && (await page.title()).trim())
  assert.equal(await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(),0)
  return {page,admin,data}
}

async function click(device,selector,expected) {
  const {page,admin} = device
  const [saved,loaded] = await Promise.all([
    page.waitForResponse(response(admin,'POST')),page.waitForResponse(response(admin,'GET')),
    page.locator(selector).first().click(),
  ])
  assert.equal(saved.status(),200)
  const receipt = (await saved.json()).data
  assert.equal(receipt.status,expected)
  device.data = await getData(loaded)
  return receipt
}
async function refresh(device) {
  const [loaded] = await Promise.all([device.page.waitForResponse(response(device.admin,'GET')),
    device.page.locator('[data-commerce-refresh]').click()])
  return device.data = await getData(loaded)
}
async function shot(device,tag) {
  const page = device.page
  assert.equal(await page.locator('[data-issued-code]').count(),0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.locator(device.admin ? '[data-local-commerce]' : '[data-local-membership]').screenshot({
    path:join(output,tag + '.png'),animations:'disabled'})
}

try {
  for (const [client,alias] of [[left,'shop-lab'],[right,'shop-lab-b'],[manager,'shop-staff']]) {
    credentials(alias)
    await client.start(alias)
  }
  const readiness = await left.call('GET','/commerce/readiness')
  assert.ok(readiness.paymentEnabled === false && readiness.realProvidersEnabled === false)
  await left.call('GET',staff,undefined,[403])
  await manager.call('GET',member,undefined,[403])
  await left.call('POST',member,{action:'CREATE',amountMinor:1},[400])
  const before = await left.call('GET',member)
  assert.equal(before.scope,'LOCAL_SANDBOX_ONLY')
  const cert = new X509Certificate(localCertificate())
  const pin = createHash('sha256').update(cert.publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser = await chromium.launch({channel:process.env.PHRASESTAR_BROWSER ?? 'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list=' + pin]})
  const admin = await open('admin')
  if (!admin.data.sku) await click(admin,'[data-commerce-publish]','ACTIVE')
  const web = await open('web')
  stage = 'create-order'
  const created = await click(web,'[data-commerce-create]','CREATED')
  const order = created.ref
  assert.match(order,/^ord_[0-9a-f-]{36}$/)
  const row = '[data-commerce-order="' + order + '"] '
  await right.call('POST',member,{action:'PAY',orderId:order},[404])
  stage = 'sandbox-payment'
  await click(web,row + '[data-commerce-pay]','PAID')
  await web.page.locator('[data-commerce-lesson]').waitFor()
  assert.equal(web.data.vipActive,true)
  await shot(web,'paid-web')
  const mobile = await open('h5')
  assert.equal(mobile.data.vipActive,true)
  await mobile.page.locator('[data-commerce-lesson]').waitFor()
  stage = 'h5-refund'
  await click(mobile,row + '[data-commerce-refund]','REFUNDED')
  assert.equal(mobile.data.vipActive,before.vipActive)
  const refreshed = await refresh(web)
  assert.equal(refreshed.vipActive,before.vipActive)
  assert.equal(refreshed.orders.find(o=>o.orderId === order).status,'REFUNDED')
  if (!before.vipActive) await web.page.locator('[data-commerce-lesson]').waitFor({state:'hidden'})
  await shot(mobile,'refunded-h5')
  stage = 'reconciliation'
  await refresh(admin)
  const reconciled = await click(admin,row + '[data-commerce-reconcile]','MATCH')
  assert.equal(reconciled.matched,true)
  stage = 'void-code'
  const issued = await click(admin,'[data-commerce-issue]','AVAILABLE')
  const display = admin.page.locator('[data-issued-code]')
  assert.ok((await display.innerText()).trim() === issued.activationCode)
  await admin.page.locator('[data-clear-issued]').click()
  await click(admin,'[data-code-ref="' + issued.ref + '"] [data-commerce-revoke]','REVOKED')
  await right.call('POST',member,{action:'REDEEM',activationCode:issued.activationCode},[409])
  stage = 'redeem-ui'
  const second = await click(admin,'[data-commerce-issue]','AVAILABLE')
  await admin.page.locator('[data-clear-issued]').click()
  await web.page.locator('input[data-commerce-code]').fill(second.activationCode)
  await click(web,'[data-commerce-redeem]','REDEEMED')
  assert.equal((await refresh(mobile)).vipActive,true)
  stage = 'concurrent-redemption'
  const issuanceKey = randomUUID()
  const issue = {action:'ISSUE'}
  const third = await manager.call('POST',staff,issue,[200],issuanceKey)
  const replay = await manager.call('POST',staff,issue,[200],issuanceKey)
  assert.ok(replay.replayed && !Object.hasOwn(replay,'activationCode'))
  const redeem = {action:'REDEEM',activationCode:third.activationCode}
  const keys = [randomUUID(),randomUUID()]
  const actors = [left,right]
  await Promise.all(actors.map((client,i)=>client.call('POST',member,redeem,[200,409],keys[i])))
  const statuses = actors.map(client=>client.calls.at(-1).status)
  assert.deepEqual([...statuses].sort(),[200,409])
  const winner = statuses.indexOf(200)
  const retried = await actors[winner].call('POST',member,redeem,[200],keys[winner])
  assert.ok(retried.replayed && retried.ref === third.ref)
  await actors[winner].call('POST',member,{action:'CREATE'},[409],keys[winner])
  stage = 'database'
  const settled = db("SELECT COUNT(*) FROM commerce_reconciliation_record WHERE " + sandbox +
    " AND order_id='" + order + "' AND state='MATCH' AND paid_amount_minor=refunded_amount_minor AND paid_amount_minor=990;")
  assert.equal(settled,'1')
  assert.equal(db("SELECT COUNT(*) FROM commerce_entitlement WHERE " + sandbox +
    " AND source_type='ORDER' AND source_ref='" + order + "' AND status='REVOKED';"),'1')
  assert.ok(/^[a-f0-9]{12}$/.test(third.ref))
  assert.equal(db("SELECT COUNT(*) FROM commerce_entitlement WHERE " + sandbox +
    " AND source_type='ACTIVATION_CODE' AND LEFT(source_ref,12)='" + third.ref + "';"),'1')
  for (const [table,column] of [['idempotency_record','response_json'],['outbox_event','payload_json'],['audit_record','attributes_json']]) {
    assert.equal(db('SELECT COUNT(*) FROM commerce_' + table + ' WHERE ' + sandbox +
      " AND CAST(" + column + " AS CHAR) REGEXP 'EF-[A-F0-9]{36}';"),'0')
  }
  assert.equal(db("SELECT COUNT(*) FROM commerce_outbox_event WHERE " + sandbox +
    " AND (status <> 'RECORDED' OR state <> 'RECORDED');"),'0')
  await refresh(admin)
  await shot(admin,'admin-reconciled')
  assert.equal(counts.errors,0)
  assert.equal(counts.blocked,0)
  console.log(JSON.stringify({result:'PASS',scope:'LOCAL_SANDBOX_ONLY',output,...counts,
    crossDevice:true,refundAndRevoke:true,competition:statuses.sort(),originalVip:before.vipActive,rawCodesStored:0}))
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',output,...counts,failures,stage,error:error.name,line:error.stack?.split('\n')
    .find(l=>l.includes('local-commerce-browser.mjs:') && !l.includes('request'))}))
  process.exitCode = 1
} finally {
  if (browser) await browser.close()
  const cleanup = await Promise.allSettled([left.finish(),right.finish(),manager.finish()])
  if (cleanup.some(result => result.status === 'rejected')) process.exitCode=1
}
