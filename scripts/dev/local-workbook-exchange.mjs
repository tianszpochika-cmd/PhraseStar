// L27-01. Write two synthetic items to a new private pack through the real
// admin page. Exchange only that pack, never alter any pre-existing material.
import './register-typescript.mjs'
import {chromium} from 'playwright'
import {createHash,randomBytes,X509Certificate} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {localCertificate,gatewayOrigin} from './local-iam.mjs'
import {loginUrl,localBrowserContext} from './local-browser-policy.mjs'
import {checkDocker,containers,run} from './windows/local.mjs'
const {itemExport}=await import('../../apps/admin-web/src/domain/local-course-export.ts')
assert.deepEqual(process.argv.slice(2),['--verify'])
const origin='http://127.0.0.1:18181'
const code='VOCAB-EN-LAB-EXCHANGE-'+randomBytes(6).toString('hex').toUpperCase()
const sourceCode='LOCAL-EN-EXCHANGE-V1',licenseCode='PENDING-REVIEW'
const input=[
  {kind:'QUESTION',stem:'By dusk, the lamps ___ already on.',fields:{options:['were','was'],answerIndex:0,cefr:'A2',explanation:'lamps 是复数。'}},
  {kind:'EXAMPLE',stem:'“Wait here,” she said, “and watch the lamps.”',fields:{translation:'“在这儿等着，”她说，“看看这些灯。”'}}
].map(row=>({...row,sourceCode,licenseCode}))
const items=input.map(item=>({contentCode:code,item}))
const spreadsheet=Buffer.from(itemExport(input.map(row=>({...row,packCode:code})),code,'xlsx'))
checkDocker()
const db=containers(['mysql']).mysql
assert(db.healthy)
const stored=()=>{
  const sql="SELECT JSON_ARRAY(kind,stem,fields_json,source_code,license_code,availability) FROM content_item WHERE tenant_id='platform' AND pack_code='"+code+"' ORDER BY kind DESC;"
  const raw=run('docker',['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --raw --default-character-set=utf8mb4 content_service'],
    {input:'START TRANSACTION READ ONLY; '+sql+' COMMIT;'})
  return raw?raw.split(/\r?\n/).map(line=>JSON.parse(line)):[]
}
assert.deepEqual(stored(),[])
const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({type:'spki',format:'der'})).digest('base64')
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
const errors=[],batch=gatewayOrigin+'/api/v1/admin/content-commands/import/batch',bridge=origin+'/__local_item_workbook'
let stage='login'
const mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
try{
  const actor=JSON.parse(readFileSync('.runtime/local-accounts/editor.json','utf8'))
  assert(/^lab-editor-[a-f0-9]{10}@local[.]invalid$/.test(actor.identifier))
  const context=await localBrowserContext(browser,origin,{viewport:{width:1366,height:900},locale:'zh-CN'},()=>errors.push('blocked'))
  let writes=0
  await context.route(bridge,route=>{
    const req=route.request()
    assert.equal(req.method(),'POST')
    assert.equal(req.headers().authorization,undefined)
    assert(req.postDataBuffer()?.length<=2*1024*1024)
    return route.continue()
  })
  await context.route(batch,route=>{
    const req=route.request()
    if(req.method()!=='POST')return route.fallback()
    const body=req.postDataJSON()
    assert.deepEqual(body,body.dryRun?{items,dryRun:true}:{items})
    if(!body.dryRun)assert.equal(++writes,1)
    return route.continue()
  })
  const page=await context.newPage()
  page.on('pageerror',()=>errors.push('page'))
  page.on('console',m=>{
    if(m.type()!=='error')return
    const status=/status of (\d{3})/.exec(m.text())?.[1]
    if(status==='422'&&m.location().url===bridge)return
    errors.push(status?'console-'+status:'console')
  })
  await page.goto(origin+'/login')
  await page.locator('input[name=identifier]:visible').first().fill(actor.identifier)
  await page.locator('input[name=password]:visible').first().fill(actor.password)
  const [auth]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click()])
  assert.equal(auth.status(),200)
  await page.waitForURL(url=>!url.pathname.includes('login'))
  await page.waitForLoadState('networkidle')
  const button=name=>page.getByRole('button',{name,exact:true})
  const open=async()=>{
    await page.goto(origin+'/items?localPack='+code)
    await page.locator('[data-draft-pack]').filter({hasText:code}).waitFor()
    await button('批量导入').click()
  }
  const file=page.locator('[role=dialog]:visible [data-batch-file]')
  const area=page.locator('[role=dialog]:visible textarea:visible').first()
  const choose=async(buffer,expected)=>{
    const [reply]=await Promise.all([page.waitForResponse(r=>r.url()===bridge),
      file.setInputFiles({name:'practice.xlsx',mimeType,buffer})])
    assert.equal(reply.status(),expected)
    await page.waitForFunction(()=>!document.querySelector('[data-batch-file]')?.disabled)
  }
  const submit=async(name)=>{
    const [reply]=await Promise.all([page.waitForResponse(r=>r.url()===batch&&r.request().method()==='POST'),button(name).click()])
    stage+='/http-'+reply.status()
    assert([200,201,202].includes(reply.status()))
    return (await reply.json()).data
  }
  stage='invalid'
  await open()
  await choose(Buffer.from('not an excel file'),422)
  await page.locator('[data-batch-error]:visible').waitFor()
  assert(await button('确认导入').isDisabled())
  stage='convert'
  await choose(spreadsheet,200)
  assert.deepEqual((await area.inputValue()).trim().split('\n').map(s=>JSON.parse(s)),input)
  assert.equal(writes,0)
  stage='check'
  const check=await submit('预检')
  assert(check.dryRun&&check.ready===2&&!check.invalid)
  assert.deepEqual(stored(),[])
  const panel=page.locator('[role=dialog]:visible').filter({has:page.locator('[data-batch-file]')})
  await panel.getByText('已读取 2 条',{exact:true}).waitFor()
  await page.locator('.questions-batch-check:visible').waitFor()
  for(const width of [1366,390]){
    stage='visual-'+width
    await page.setViewportSize({width,height:900})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    await panel.screenshot({path:'.runtime/l27-workbook-'+width+'.png',animations:'disabled'})
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1))
  }
  await page.setViewportSize({width:1366,height:900})
  const text=await area.inputValue()
  await area.fill(text+' ')
  assert(await button('确认导入').isDisabled())
  await area.fill(text)
  stage='apply'
  const receipt=await submit('确认导入')
  assert.equal(receipt.accepted,2)
  const expected=input.map(i=>[i.kind,i.stem,i.fields,i.sourceCode,i.licenseCode,'DRAFT'])
  assert.deepEqual(stored(),expected)
  stage='readback'
  await page.reload()
  await page.locator('[data-course-export]').click()
  const exports={}
  for(const format of ['json','xlsx']){
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-export-'+format+']').click()])
    exports[format]=readFileSync(await download.path())
  }
  const ordered=rows=>[...rows].sort((a,b)=>a.kind.localeCompare(b.kind))
  assert.deepEqual(ordered(JSON.parse(exports.json.toString('utf8'))),ordered(input))
  stage='roundtrip'
  await open()
  await choose(exports.xlsx,200)
  assert.deepEqual(ordered((await area.inputValue()).trim().split('\n').map(s=>JSON.parse(s))),ordered(input))
  await file.setInputFiles({name:'questions.json',mimeType:'application/json',buffer:exports.json})
  await page.waitForFunction(()=>!document.querySelector('[data-batch-file]')?.disabled)
  assert.deepEqual(ordered(JSON.parse(await area.inputValue())),ordered(input))
  assert.equal(writes,1)
  assert.deepEqual(stored(),expected)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({result:'PASS',code,ready:check.ready,writes,accepted:receipt.accepted,readBack:2,formats:['xlsx','json'],invalid:422}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',code,stage,errors,name:error.name,line:error.stack?.split('\n').find(s=>s.includes('local-workbook-exchange.mjs:'))}))
  process.exitCode=1
} finally {await browser.close()}
