// L17-05. Playwright runs against three separate IAM identities and only one new synthetic case.
import assert from 'node:assert/strict'
import { createHash,X509Certificate } from 'node:crypto'
import { lstatSync,mkdtempSync,readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { localBrowserContext,loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { gatewayOrigin,localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { checkDocker,containers,root,run,readJson,safeDirectory } from '../../../scripts/dev/windows/local.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
checkDocker()
const mysql = containers(['mysql']).mysql
assert.ok(mysql?.healthy)
const {host,services} = readJson(join(root,'config/local-ports.json'))
assert.equal(host,'127.0.0.1')
const origin = 'http://' + host + ':' + services['admin-web-dev'].port
const endpoint = gatewayOrigin + '/api/v1/admin/'
const ops = endpoint+'ops/local-lab', wf = endpoint+'recovery/local-lab'
const output = mkdtempSync(join(tmpdir(),'phrasestar-ops-'))
const hash = value => createHash('sha256').update(value).digest('hex').slice(0,16)
const counters = {blocked:0,errors:0,warnings:0,posts:0}
let browser,stage='setup',sample
const jobs = new Set()
const statuses = []
function credentials(alias) {
  assert.ok(['ops-maker','ops-reviewer','ops-runner'].includes(alias))
  const folder = join(root,'.runtime','local-accounts')
  safeDirectory(folder)
  const text = suffix => {
    const file = join(folder,alias+suffix)
    const info = lstatSync(file)
    assert.ok(info.isFile() && info.nlink===1 && info.size<4096)
    return readFileSync(file,'utf8')
  }
  const {identifier,password} = JSON.parse(text('.json'))
  assert.ok(new RegExp('^lab-'+alias+'-[a-f0-9]{10}@local[.]invalid$').test(identifier)
    && identifier===text('.registered') && typeof password==='string' && password.length>20)
  return {identifier,password}
}
function match(path,verb) {
  return response => response.url()===path && response.request().method()===verb
}
async function loadPage(alias) {
  stage='login-'+alias
  const context = await localBrowserContext(browser,origin,{viewport:{width:1360,height:960},
    reducedMotion:'reduce',acceptDownloads:true},() => counters.blocked++)
  await context.route('**/*',route => {
    const request = route.request()
    if (request.method()==='POST' && [ops,wf].includes(request.url())) {
      const body = request.postDataJSON()
      const expected = body.action==='FILE' ? ['action'] : body.caseId ? ['action','caseId'] : ['action','jobId']
      const permitted = alias==='ops-maker' ? ['FILE','TRIAGE','ISOLATE','ESCALATE','CLOSE','REQUEST_EXPORT']
        : alias==='ops-reviewer' ? ['APPROVE','REJECT'] : ['EXECUTE','DOWNLOAD']
      if (permitted.includes(body.action) && Object.keys(body).sort().join()===expected.join()
          && (body.action==='FILE' || (body.caseId && body.caseId===sample?.caseId) || jobs.has(body.jobId))) {
        counters.posts++
        return route.continue()
      }
    }
    return route.fallback()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(25000)
  page.on('pageerror',() => counters.errors++)
  page.on('console',entry => {
    if (entry.type()==='error') counters.errors++
    if (entry.type()==='warning') counters.warnings++
  })
  page.on('response',response => {
    if (response.status()>=400 && statuses.length<8) statuses.push(response.status())
  })
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'})
  const field = page.locator('input[name=identifier]:visible').first()
  await field.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password} = credentials(alias)
  await field.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [signed] = await Promise.all([page.waitForResponse(match(loginUrl,'POST')),
    page.locator('button[type=submit]').first().click()])
  assert.ok(signed.ok())
  await page.waitForFunction(() => !location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage='mount-'+alias
  const [cases,approvals] = await Promise.all([page.waitForResponse(match(ops,'GET')),page.waitForResponse(match(wf,'GET')),
    page.goto(origin+'/dashboard?localOperations=1',{waitUntil:'domcontentloaded'})])
  assert.ok(cases.ok() && approvals.ok())
  for(const [response,field] of [[cases,'cases'],[approvals,'tasks']]) {
    const {data,meta}=await response.json()
    assert.equal(meta.pageSize,20)
    assert.ok(data[field].length<=meta.pageSize)
    assert.equal(meta.hasMore,!!meta.nextCursor)
    assert.equal(meta.apiVersion,'v1')
    assert.match(meta.traceId,/^[0-9a-f]{32}$/)
  }
  await page.locator('[data-local-operations] .ops-grid').waitFor()
  assert.equal(await page.locator('vite-error-overlay').count(),0)
  assert.equal(await page.locator('[data-ops-file]').count(),alias==='ops-maker'?1:0)
  return page
}
const row = id => '[data-ops-task="'+id+'"] '
async function change(page,selector,action,approval=false) {
  stage=action
  const url = ['FILE','TRIAGE','ISOLATE','ESCALATE','CLOSE'].includes(action) ? ops : wf
  const [response,left,right] = await Promise.all([
    page.waitForResponse(match(url,'POST')).then(reply => {assert.ok(reply.ok());return reply}),
    page.waitForResponse(match(ops,'GET')),page.waitForResponse(match(wf,'GET')),
    (async () => {
      await page.locator(selector).click()
      if (approval) await page.locator('.el-message-box:visible .el-button--primary').click()
    })(),
  ])
  assert.equal(response.request().postDataJSON().action,action)
  assert.ok(left.ok() && right.ok())
  await page.locator('[data-ops-refresh]:enabled').waitFor()
  assert.equal(await page.locator('[data-ops-error]').count(),0)
  return (await response.json()).data
}
async function shot(page,name) {
  await page.waitForLoadState('networkidle')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth+1))
  await page.locator('[data-local-operations]').screenshot({path:join(output,name+'.png'),animations:'disabled'})
}
try {
  const cert = new X509Certificate(localCertificate())
  const pin = createHash('sha256').update(cert.publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser = await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin]})
  const maker = await loadPage('ops-maker')
  sample = await change(maker,'[data-ops-file]','FILE')
  assert.match(sample.caseId,/^rsk_[a-f0-9]{32}$/)
  assert.match(sample.traceId,/^[a-f0-9]{32}$/)
  const target = '[data-ops-case="'+sample.caseId+'"] '
  for (const action of ['TRIAGE','ISOLATE','ESCALATE','CLOSE']) {
    const result = await change(maker,target+'[data-ops-advance]',action)
    assert.equal(result.history.at(-1),action)
    assert.equal(result.traceId,sample.traceId)
  }
  const ask = async () => {
    const {task} = await change(maker,target+'[data-ops-export]','REQUEST_EXPORT')
    assert.match(task.jobId,/^[a-f0-9-]{36}$/)
    jobs.add(task.jobId)
    return task.jobId
  }
  const rejected = await ask(), approved = await ask()
  assert.equal(jobs.size,2)
  assert.equal(await maker.locator('[data-ops-approve]').count(),0)
  await shot(maker,'maker')
  await maker.context().close()
  const reviewer = await loadPage('ops-reviewer')
  assert.equal((await change(reviewer,row(rejected)+'[data-ops-reject]','REJECT',true)).task.status,'REJECTED')
  assert.equal((await change(reviewer,row(approved)+'[data-ops-approve]','APPROVE',true)).task.status,'APPROVED')
  assert.equal(await reviewer.locator('[data-ops-execute]').count(),0)
  await reviewer.setViewportSize({width:390,height:844})
  await shot(reviewer,'reviewer-390')
  await reviewer.context().close()
  const runner = await loadPage('ops-runner')
  assert.equal(await runner.locator(row(rejected)+'[data-ops-execute]').count(),0)
  assert.equal((await change(runner,row(approved)+'[data-ops-execute]','EXECUTE',true)).task.status,'EXECUTED')
  const [download,result] = await Promise.all([runner.waitForEvent('download'),change(runner,row(approved)+'[data-ops-download]','DOWNLOAD')])
  const body = JSON.parse(readFileSync(await download.path(),'utf8'))
  await download.delete()
  assert.deepEqual(body,result.report)
  assert.equal(body.redacted,true)
  assert.equal(body.caseDigest,hash(sample.caseId))
  assert.equal(body.traceDigest,hash(sample.traceId))
  assert.deepEqual(body.history,['FILE','TRIAGE','ISOLATE','ESCALATE','CLOSE'])
  assert.ok(!JSON.stringify(body).includes(sample.caseId) && !JSON.stringify(body).includes(sample.traceId))
  await shot(runner,'runner')
  const sql = "SELECT COUNT(*) FROM audit_local_ops_summary WHERE job_id='"+approved+
    "' AND report_json IS NOT NULL AND report_json NOT LIKE '%rsk_%' AND cleared_at IS NULL;"
  assert.equal(+run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B audit_service'],{input:sql}),1)
  assert.equal(counters.blocked,0)
  assert.equal(counters.errors,0)
  console.log(JSON.stringify({result:'PASS',scope:'local operations',separateRoles:3,redacted:true,reviewed:2,
    traceDigest:body.traceDigest,output,...counters}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',stage,output,...counters,statuses,error:error.name,
    line:error.stack?.split('\n').find(s => s.includes('local-operations-browser.mjs:'))}))
  process.exitCode=1
} finally { if(browser) await browser.close() }
