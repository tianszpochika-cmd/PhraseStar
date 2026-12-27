// L52. Exercise the actual editorial screens and B9 store on a fresh synthetic
// collection only. IAM role grants are scoped and always restored in finally.
import assert from 'node:assert/strict'
import { createHash,randomBytes,randomUUID,X509Certificate } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { lstatSync,mkdtempSync } from 'node:fs'
import { chromium } from 'playwright'
import { root,readJson,run,safeDirectory,containers,checkDocker } from '../../../scripts/dev/windows/local.mjs'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { gatewayOrigin,localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { localBrowserContext,loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { grantCourseRole,verifyActors,itemActors } from '../../../scripts/dev/local-course-roles.mjs'

const [action,...extra]=process.argv.slice(2)
assert(action==='--verify' && extra.length===0)
const {host,services}=readJson(join(root,'config/local-ports.json'))
const origin='http://'+host+':'+services['admin-web-dev'].port
assert.equal(origin,'http://127.0.0.1:18181')
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
checkDocker()
const mysql=containers(['mysql']).mysql
assert(mysql?.healthy)
const sql=(schema,input)=>{
  assert(['iam_service','content_service'].includes(schema))
  if(schema==='content_service')assert(/^SELECT /i.test(input))
  return run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 '+schema],{input})
}
const pack='VOCAB-EN-LAB-EXCHANGE-'+randomBytes(6).toString('hex').toUpperCase()
const readingCode='lab.editorial.read.'+pack.slice(-12).toLowerCase()
const api='/admin/content-commands'
const url=gatewayOrigin+'/api/v1'+api
const path=origin+'/items?localPack='+pack
const post=['ITEM_UPSERT','ITEM_SUBMIT_REVIEW']
const roles=[post,['ITEM_REVIEW_FIRST'],['ITEM_REVIEW_FINAL'],['ITEM_PUBLISH','ITEM_UNPUBLISH']]
const summary={pack,grants:0,restored:0,posts:0,errors:0,warnings:0,denied:0,replays:0,blocked:0,legacyPreserved:false}
const issues=[]
const cleanups=[]
const owner=localClient(),peer=localClient()
safeDirectory(join(root,'.runtime'))
const output=mkdtempSync(join(root,'.runtime/l52-items-'))
summary.evidence=output.slice(output.lastIndexOf('l52-items-'))
let stage='precheck',browser,expectedNotice=0
const current=page=>page.locator('[data-item-workbench]')
const rows=page=>page.locator('[data-item-row]')
const row=(page,id)=>page.locator('[data-item-row="'+id+'"]')
const work=page=>page.locator('[data-item-workbench]')
const input=(page,key)=>page.locator('[data-item-'+key+'] :is(textarea,input),:is(textarea,input)[data-item-'+key+']').first()
const list=r=>r.request().method()==='GET'&&r.url().startsWith(url+'?')&&new URL(r.url()).searchParams.get('kind')==='ITEM'
const command=r=>r.url()===url && r.request().method()==='POST'
const history=r=>r.url().startsWith(url+'/items/revisions?') && r.request().method()==='GET'
function readActor(alias){
  const folder=join(root,'.runtime/local-accounts')
  safeDirectory(folder)
  const file=join(folder,alias+'.json')
  const stats=lstatSync(file)
  assert(stats.isFile()&&stats.nlink===1&&stats.size<4096)
  const {identifier,password}=readJson(file)
  assert(new RegExp('^lab-'+alias+'-[0-9a-f]{10}@local[.]invalid$').test(identifier)&&password.length>20)
  return {identifier,password}
}
async function prepare() {
  assert.equal(verifyActors(sql,{requireAll:true}).verified,4)
  for(const [alias,grant] of itemActors){
    const client=localClient()
    try{
      await client.start(alias)
      const me=await client.call('GET','/iam/principal/me')
      assert.equal(me.status,'ACTIVE')
      assert.equal(me.consentState.accepted,true)
      grantCourseRole(sql,cleanups,alias,grant,me.principalId)
      summary.grants++
    }finally{await client.finish()}
  }
  await owner.start(itemActors[0][0])
  await peer.start(itemActors[1][0])
}
async function open(index) {
  stage='login-'+index
  const context=await localBrowserContext(browser,origin,{viewport:{width:1366,height:920},reducedMotion:'reduce'},()=>summary.blocked++)
  await context.route('**/*',route=>{
    const req=route.request()
    if(req.url()===url&&req.method()==='POST'){
      const body=req.postDataJSON()
      if(body.contentCode===pack&&roles[index].includes(body.command)){
        summary.posts++
        return route.continue()
      }
      if(index===0 && body.contentCode===readingCode && body.command==='CREATE_DRAFT' &&
          body.expectedStateVersion===0 && body.content?.licenseCode==='PENDING-REVIEW' &&
          body.content?.sourceCode==='LOCAL-EDITORIAL-SAMPLE' && !body.content?.allowsLearning &&
          !body.content?.authorizationEvidenceRef && !body.content?.permittedChannels?.length){
        summary.posts++
        return route.continue()
      }
    }
    return route.fallback()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(25000)
  page.on('pageerror',()=>summary.errors++)
  page.on('console',m=>{
    if(m.type()==='warning')summary.warnings++
    if(m.type()==='error'){
      if(m.location().url===url&&/status of 409\b/.test(m.text()))expectedNotice++
      else if(m.location().url===url+'/placement/editions'&&/status of 429\b/.test(m.text()))
        summary.rateNotice=(summary.rateNotice??0)+1
      else summary.errors++
    }
  })
  page.on('response',r=>{if(r.status()>=400&&issues.length<9)issues.push({stage,method:r.request().method(),status:r.status()})})
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'})
  const user=page.locator('input[name=identifier]:visible').first()
  await user.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password}=readActor(itemActors[index][0])
  await user.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click()])
  assert(signed.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage='collection-'+index
  const [reply]=await Promise.all([page.waitForResponse(list),page.goto(path,{waitUntil:'domcontentloaded'})])
  assert.equal(reply.status(),200)
  const tag=page.locator('[data-draft-pack]')
  await tag.waitFor()
  assert.equal((await tag.innerText()).trim(),pack)
  if(index)assert.equal(await page.locator('[data-item-create]').isDisabled(),true)
  return page
}
async function select(page,control,name,value){
  const field=page.locator('[data-item-'+control+']').first()
  await field.click()
  await page.locator('[data-item-'+name+'="'+value+'"]:visible').first().click()
}
async function choose(page,key,value){await select(page,key,key+'-option',value)}
async function save(page){
  const [write,refresh]=await Promise.all([page.waitForResponse(command),page.waitForResponse(list),
    page.locator('[data-item-save]').click()])
  assert.equal(write.status(),202);assert.equal(refresh.status(),200)
  const rec=(await write.json()).data
  assert.equal(rec.itemStatus,'DRAFT')
  assert.match(rec.itemId,/^[a-z]{2}_[a-z0-9]{12}$/)
  await current(page).waitFor({state:'hidden'})
  await row(page,rec.itemId).waitFor()
  return {rec,body:write.request().postDataJSON(),key:await write.request().headerValue('idempotency-key')}
}
async function newItem(page,kind,stem) {
  await page.locator('[data-item-create]').click()
  await current(page).waitFor()
  if(kind!=='QUESTION')await choose(page,'kind',kind)
  await input(page,'stem').fill(stem)
}
async function choices(page){
  await input(page,'choice="0"').fill('goes')
  await input(page,'choice="1"').fill('go')
  await page.locator('[data-item-correct="0"]').click()
  await choose(page,'level','A2')
  await choose(page,'difficulty','2')
  await input(page,'skill').fill('present-simple')
  await input(page,'explanation').fill('主语为第三人称单数，动词使用 goes。')
}
async function confirm(page) {
  await page.locator('.el-message-box:visible .el-button--primary').last().click()
}
async function lifecycle(page,id,action,expected,confirmDialog=true) {
  stage=action
  const [write,refresh]=await Promise.all([page.waitForResponse(command),page.waitForResponse(list),
    (async()=>{
      await row(page,id).locator('[data-item-'+action+']').click()
      if(confirmDialog)await confirm(page)
    })()])
  assert.equal(write.status(),202)
  assert.equal(refresh.status(),200)
  assert.equal((await write.json()).data.itemStatus,expected)
}
async function reload(page) {
  const [refresh]=await Promise.all([page.waitForResponse(list),page.reload({waitUntil:'domcontentloaded'})])
  assert.equal(refresh.status(),200)
  return (await refresh.json()).data.map(item=>item.item)
}
async function formalDraft(page){
  stage='placement-preview'
  const loaded=r=>r.url()===url+'/placement/editions'&&r.request().method()==='GET'
  const [first]=await Promise.all([page.waitForResponse(loaded),page.locator('[data-placement-open]').click()])
  if(first.status()===429){
    await page.locator('[data-placement-issue="limited"]').waitFor()
    const retry=page.locator('[data-placement-retry]')
    await retry.waitFor()
    await page.locator('[data-placement-error]').screenshot({path:join(output,'rate.png')})
    stage='natural-window'
    await wait(62000)
    const [response]=await Promise.all([page.waitForResponse(loaded),retry.click()])
    assert.equal(response.status(),200)
    summary.rateRecovered=true
  } else assert.equal(first.status(),200)
  await page.locator('[data-placement-preview]').click()
  await page.locator('[data-placement-bank] [data-trial-choice="0"]').click()
  await page.locator('[data-placement-bank] [data-trial-check]').click()
  await page.locator('[data-placement-bank] [data-trial-result]').waitFor()
  summary.placementPreview=true
  stage='safe-reading'
  await page.goto(origin+'/content',{waitUntil:'domcontentloaded'})
  await page.waitForLoadState('networkidle')
  await page.locator('[data-editorial-new]').click()
  const field=name=>page.locator('[data-'+name+'] :is(input,textarea),:is(input,textarea)[data-'+name+']').first()
  await field('editorial-code').fill(readingCode)
  await field('editorial-title').fill('The night desk')
  await field('editorial-source').fill('LOCAL-EDITORIAL-SAMPLE')
  await field('editorial-license').fill('PENDING-REVIEW')
  await page.locator('[data-reading-builder]').click()
  await field('reading-goal').fill('Find the collection point.')
  await field('reading-text="0"').fill('After six, parcels are kept at the night desk.')
  await field('reading-translation="0"').fill('六点后，包裹存放在夜间服务台。')
  await field('reading-stem').fill('Where can you pick up a parcel at seven?')
  await field('reading-option="0"').fill('At the night desk')
  await field('reading-option="1"').fill('In a locker')
  await page.locator('[data-reading-correct="0"]').click()
  await page.locator('[data-reading-evidence]').click()
  await page.locator('[data-reading-block="0"]:visible').first().click()
  await page.locator('[data-reading-preview]').click()
  await page.locator('[data-reading-editor] [data-trial-choice="0"]').click()
  await page.locator('[data-reading-editor] [data-trial-check]').click()
  await page.locator('[data-reading-editor] [data-trial-result]').waitFor()
  await page.locator('[data-reading-editor]').screenshot({path:join(output,'reading-preview.png')})
  await page.locator('[data-reading-apply]').click()
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('input')).some(node=>/^[a-f0-9]{64}$/.test(node.value)))
  const [written]=await Promise.all([page.waitForResponse(command),page.locator('[data-editorial-create]').click()])
  assert.equal(written.status(),202)
  const body=written.request().postDataJSON()
  assert.equal(body.contentCode,readingCode)
  assert.equal(body.content.gradableQuestions[0].evidenceBlockId,'block-1')
  assert(!/correctOption|answerRule|evidenceBlockId|readingArticle|gradableQuestions/.test(JSON.stringify(body.content.items)))
  const data=await owner.call('GET',api+'/'+readingCode)
  assert(!/correctOption|answerRule|evidenceBlockId|readingRuleSeal|gradableQuestions|readingArticle/.test(JSON.stringify(data)))
  const stored=sql('content_service',"SELECT JSON_ARRAY(v.status,v.version_no,CAST(v.rights_allows_learning=1 AS UNSIGNED),"+
    "CAST(c.current_published_version_id IS NOT NULL AS UNSIGNED),v.payload_json->>'$.gradableQuestions[0].answerRule.correctOption',"+
    "v.payload_json->>'$.gradableQuestions[0].evidenceBlockId',JSON_LENGTH(v.payload_json->'$.readingArticle.blocks')) "+
    "FROM content_definition c JOIN content_version v ON c.content_id=v.content_id WHERE c.tenant_id='platform' AND c.content_code='"+readingCode+"';")
  assert.deepEqual(JSON.parse(stored),['DRAFT',1,0,0,'a','block-1',1])
  summary.sealedDraft=true
}
async function verify() {
  await prepare()
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
  const page=await open(0)
  assert.equal(await rows(page).count(),0)
  stage='passage'
  await newItem(page,'PASSAGE','An early start')
  await page.locator('[data-item-add-paragraph]').click()
  await input(page,'paragraph="0"').fill('Lea goes to school by bus on Fridays.')
  await input(page,'translated="0"').fill('莉娅星期五坐公交车上学。')
  const passage=await save(page)
  stage='variant'
  await newItem(page,'QUESTION','The last bus ___ past our house at six.')
  await choices(page)
  const variant=await save(page)
  stage='question'
  await newItem(page,'QUESTION','Lea ___ to school by bus on Fridays.')
  assert(await page.locator('[data-item-save]').isDisabled())
  await choices(page)
  await select(page,'variants','variant-option',variant.rec.itemId)
  await page.keyboard.press('Escape')
  await select(page,'passage','passage-option',passage.rec.itemId)
  await select(page,'evidence','evidence-option',0)
  await page.locator('[data-item-preview]').click()
  await page.locator('[data-trial-choice="1"]').click()
  await page.locator('[data-trial-check]').click()
  await page.locator('[data-trial-result]').waitFor()
  assert((await page.locator('[data-trial-result]').innerText()).includes('goes'))
  await work(page).screenshot({path:join(output,'trial.png')})
  await page.locator('[data-trial-reset]').click()
  await page.locator('[data-trial-choice="0"]').click()
  await page.locator('[data-trial-check]').click()
  await page.locator('[data-trial-result]').waitFor()
  await page.locator('[data-item-preview]').click()
  await page.setViewportSize({width:390,height:844})
  await page.waitForFunction(()=>{
    const el=document.querySelector('[data-item-workbench]')
    return el && el.clientWidth>0 && el.scrollWidth<=el.clientWidth+1
  })
  await work(page).screenshot({path:join(output,'editor-narrow.png')})
  await page.setViewportSize({width:1366,height:920})
  const first=await save(page)
  const id=first.rec.itemId
  assert.equal(first.rec.itemStateVersion,1)
  assert.deepEqual(first.body.item.fields.variantIds,[variant.rec.itemId])
  assert.deepEqual(first.body.item.fields.variantVersions,[1])
  assert.equal(first.body.item.fields.passageVersion,1)
  assert.equal(first.body.item.fields.evidenceBlockId,'block-1')
  stage='replay'
  assert.equal((await owner.call('POST',api,first.body,[202],first.key)).itemId,id)
  summary.replays++
  await owner.call('POST',api,{...first.body,item:{...first.body.item,stem:'Changed'}},[409],first.key)
  summary.denied++
  stage='stale'
  await row(page,id).locator('[data-item-edit]').click()
  await input(page,'stem').fill('Unsaved view')
  const upgrade={...first.body,itemId:id,expectedStateVersion:1,item:{...first.body.item,stem:'Lea ___ to the library each Friday.',
    fields:{...first.body.item.fields,extraNote:{retained:true}}}}
  const changed=await owner.call('POST',api,upgrade,[202],randomUUID())
  assert.equal(changed.itemStateVersion,2)
  const [conflict]=await Promise.all([page.waitForResponse(command),page.locator('[data-item-save]').click()])
  assert.equal(conflict.status(),409)
  await page.locator('[data-item-load-latest]').waitFor()
  assert.equal(await input(page,'stem').inputValue(),'Unsaved view')
  assert(await page.locator('[data-item-save]').isDisabled())
  await page.locator('[data-item-load-latest]').click()
  await confirm(page)
  await page.waitForFunction(()=>!document.querySelector('[data-item-conflict]'))
  assert.equal(await input(page,'stem').inputValue(),upgrade.item.stem)
  await input(page,'stem').fill('Lea ___ to school by bus every Friday.')
  const v3=await save(page)
  assert.equal(v3.rec.itemStateVersion,3)
  assert.deepEqual(v3.body.item.fields.extraNote,{retained:true})
  summary.legacyPreserved=true
  stage='history'
  const historyPath=api+'/items/revisions?packCode='+pack+'&itemId='+id
  await peer.call('GET',historyPath,undefined,[403])
  summary.denied++
  const p1=await owner.call('GET',historyPath+'&pageSize=1',undefined,[200],undefined,undefined,undefined,true)
  assert(p1.meta.hasMore && typeof p1.meta.nextCursor==='string')
  const p2=await owner.call('GET',historyPath+'&pageSize=1&cursor='+p1.meta.nextCursor)
  assert.equal(p2.versions[0].stateVersion,2)
  await owner.call('GET',historyPath.replace(id,variant.rec.itemId)+'&pageSize=1&cursor='+p1.meta.nextCursor,undefined,[409])
  summary.denied++
  await row(page,id).locator('[data-item-edit]').click()
  const [log]=await Promise.all([page.waitForResponse(history),page.locator('[data-item-history]').click()])
  const data=(await log.json()).data
  assert.deepEqual(data.versions.map(x=>x.stateVersion),[3,2,1])
  assert.equal(data.versions[0].withheld,true)
  assert.equal(data.versions[1].withheld,true)
  assert.equal(data.versions[2].withheld,false)
  assert(!JSON.stringify(data).includes('extraNote'))
  await page.locator('[data-item-revision="1"] [data-item-restore]').click()
  assert.equal(await input(page,'stem').inputValue(),first.body.item.stem)
  const restored=await save(page)
  assert.equal(restored.rec.itemStateVersion,4)
  assert.deepEqual(restored.body.item.fields.extraNote,{retained:true})
  stage='submit'
  await lifecycle(page,id,'submit','IN_REVIEW')
  const l1=await open(1)
  const l2=await open(2)
  const publisher=await open(3)
  await lifecycle(l1,id,'approve-first','IN_REVIEW',false)
  await reload(l2)
  await lifecycle(l2,id,'approve-final','APPROVED',false)
  const publishedView=await reload(publisher)
  assert(!Object.hasOwn(publishedView.find(x=>x.itemId===id).fields,'answerIndex'))
  await lifecycle(publisher,id,'publish','PUBLISHED')
  await lifecycle(publisher,id,'withdraw','APPROVED')
  stage='sql'
  const proof=sql('content_service',"SELECT JSON_ARRAY(state_version,availability,fields_json->>'$.extraNote.retained',"+
    "fields_json->>'$.evidenceBlockId',fields_json->>'$.answerIndex') FROM content_item WHERE pack_code='"+pack+"' AND item_id='"+id+"';"+
    "SELECT JSON_ARRAY(COUNT(*),COUNT(DISTINCT state_version),SUM(availability='PUBLISHED')) FROM content_item_revision "+
    "WHERE pack_code='"+pack+"' AND item_id='"+id+"';").split(/\r?\n/).map(s=>JSON.parse(s))
  assert.deepEqual(proof,[[9,'APPROVED','true','block-1','0'],[9,9,1]])
  summary.revisions=9
  await formalDraft(page)
  assert.equal(summary.blocked,0)
  assert.equal(summary.errors,0)
  assert.equal(summary.warnings,0)
  assert(expectedNotice<=1)
  summary.expectedConflict=expectedNotice
}
let failure
try{await verify()}catch(e){failure=e}
finally{
  await browser?.close().catch(()=>{})
  await Promise.allSettled([owner.finish(),peer.finish()])
  const errors=[]
  for(const cleanup of cleanups.reverse())try{cleanup()}catch(e){errors.push(e)}
  if(!failure && errors.length)failure=errors[0]
  try {summary.restored=verifyActors(sql,{requireAll:true}).verified}catch(e){failure??=e}
}
if(failure){
  const line=failure.stack?.split('\n').find(s=>s.includes('local-editorial-items.mjs:'))?.match(/:(\d+):\d+\)?$/)?.[1]
  console.error(JSON.stringify({result:'FAIL',stage,line,name:failure.name,issues,...summary}))
  process.exitCode=1
}else console.log(JSON.stringify({result:'PASS',...summary}))
