// L52 unified catalogue. The real admin app owns writes. Keep the original
// v7 book and all lesson publications intact. Grade through Assessment only.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto'
import { lstatSync,readFileSync,mkdtempSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { root,readJson,run,safeDirectory,containers,checkDocker } from '../../../scripts/dev/windows/local.mjs'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { gatewayOrigin,localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { localBrowserContext,loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { grantCourseRole,verifyActors,outlineActors } from '../../../scripts/dev/local-course-roles.mjs'

const [mode,prior,...extra]=process.argv.slice(2)
assert(!extra.length && (mode==='--verify'&&!prior || ['--continue','--readback'].includes(mode)&&/^l52-program-[A-Za-z0-9_-]{6}$/.test(prior)))
const base=join(root,'.runtime')
safeDirectory(base)
const folder=prior?join(base,prior):mkdtempSync(join(base,'l52-program-'))
safeDirectory(folder)
const proof=join(folder,'owner.json')
const runId=prior??folder.slice(folder.lastIndexOf('l52-program-'))
const alias=prior?readJson(proof).fixture:'program-'+randomBytes(5).toString('hex')
assert(/^program-[a-f0-9]{10}$/.test(alias))
const admin='/admin/content-commands/curriculum/outline'
const shelf='/content/learner/curriculum/outline'
const sessions='/assessment/sessions'
const resume='/assessment/study-rounds/workbook-resume'
const code='lab.practice.workbook.a1.2'
const title='A new route through the workbooks'
const versionName='First stop · '+runId.slice(-6)
const hostKey=['admin-web-dev','learner-web-dev','mobile-h5-dev']
const ports=readJson(join(root,'config/local-ports.json'))
const origins=hostKey.map(key=>'http://'+ports.host+':'+ports.services[key].port)
assert.deepEqual(origins,['http://127.0.0.1:18181','http://127.0.0.1:18180','http://127.0.0.1:18183'])
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
const expected=[['SAVE','SUBMIT','RESTORE'],['APPROVE_FIRST'],['APPROVE_FINAL'],['PUBLISH','ROLLBACK','WITHDRAW']]
checkDocker()
const mysql=containers(['mysql']).mysql
assert(mysql?.healthy)
const sql=(schema,input)=>{
  assert(['iam_service','content_service','assessment_service','learning_service'].includes(schema))
  if(schema!=='iam_service')assert(/^SELECT /i.test(input))
  return run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 '+schema],{input})
}
const hash=text=>createHash('sha256').update(text).digest('hex')
const api=path=>gatewayOrigin+'/api/v1'+path
const match=(path,method='GET')=>reply=>reply.request().method()===method && reply.url().split('?')[0]===api(path)
const summary={mode,runId,posts:0,grants:0,restored:0,errors:0,warnings:0,blocked:0}
const learner=localClient(),editor=localClient()
const cleanup=[],issues=[]
let browser,stage='initial',owner
const materials=()=>hash(sql('content_service',"SELECT d.content_code,d.current_published_version_id,v.version_no,"+
  "SHA2(v.payload_json,256),v.rights_source_code,v.rights_license_code,v.rights_allows_learning FROM content_definition d "+
  "JOIN content_version v ON d.current_published_version_id=v.content_version_id WHERE d.tenant_id='platform' "+
  "AND d.content_code LIKE 'lab.practice.%' ORDER BY d.content_code;"))
const oldBook=()=>hash(sql('content_service',"SELECT version_no,payload_hash,SHA2(book_json,256),program_hash FROM "+
  "content_local_outline_version WHERE version_no<=8 ORDER BY version_no;"))
const safe=raw=>!/(answerRule|answerOption|selectedOption|ruleDigest|questionIds|sourceDigest|readingRuleSeal|privateKey)/.test(JSON.stringify(raw))
const blockedData=raw=>!/(answerRule|answerOption|selectedOption|ruleDigest|readingRuleSeal|privateKey)/.test(JSON.stringify(raw))
const flatten=p=>p.courses.flatMap(c=>c.chapters.flatMap(ch=>ch.lessons))
const credentials=name=>{
  assert([alias,...outlineActors.map(([n])=>n)].includes(name))
  const directory=join(base,'local-accounts')
  safeDirectory(directory)
  function raw(suffix){
    const f=join(directory,name+suffix),st=lstatSync(f)
    assert(st.isFile()&&st.nlink===1&&st.size<4096)
    return readFileSync(f,'utf8')
  }
  const {identifier,password}=JSON.parse(raw('.json'))
  assert(identifier===raw('.registered')&&new RegExp('^lab-'+name+'-[a-f0-9]{10}@local[.]invalid$').test(identifier)&&password.length>20)
  return {identifier,password}
}
const person=async()=>{
  credentials(alias)
  await learner.start(alias)
  const me=await learner.call('GET','/iam/principal/me')
  assert(/^[a-f0-9-]{36}$/.test(me.principalId))
  owner=hash(me.principalId)
}
async function privileges(){
  stage='four-actors'
  for(const [name,grant] of outlineActors){
    const client=localClient()
    credentials(name)
    try {
      await client.start(name)
      const me=await client.call('GET','/iam/principal/me')
      assert.equal(me.status,'ACTIVE')
      grantCourseRole(sql,cleanup,name,grant,me.principalId)
      summary.grants++
    } finally {await client.finish()}
  }
  await editor.start(outlineActors[0][0])
}
async function open(index,mobile=false) {
  const staff=index<4
  const origin=origins[staff?0:mobile?2:1]
  const auth=staff?outlineActors[index][0]:alias
  const route=origin+(staff?'/dashboard':mobile?'/#/pages/learn/learn':'/courses')+'?localOutline=1'
  const ctx=await localBrowserContext(browser,origin,{viewport:mobile?{width:390,height:844}:{width:1366,height:920},
    hasTouch:mobile,reducedMotion:'reduce',acceptDownloads:staff},()=>summary.blocked++)
  await ctx.route('**/*',r=>{
    const request=r.request()
    if(mode!=='--readback' && request.method()==='POST' && request.url().startsWith(api('/'))) {
      const path=request.url().slice(api('').length)
      if(staff && path===admin && expected[index].includes(request.postDataJSON().action)){
        summary.posts++
        return r.continue()
      }
      if(!staff && path===sessions){
        const body=request.postDataJSON()
        if(body.contentCode===code && body.mode==='PRACTICE' && body.itemIds?.length===1)return r.continue()
      }
      if(!staff && /^\/assessment\/sessions\/asess_[a-f0-9]{32}\/attempts$/.test(path)){
        const body=request.postDataJSON()
        if(body.items?.length===1 && body.items[0].responseType==='CHOICE' && body.items[0].selectedOptionIds?.length===1)return r.continue()
      }
    }
    return r.fallback()
  })
  const page=await ctx.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror',()=>summary.errors++)
  page.on('console',m=>{if(m.type()==='error')summary.errors++;if(m.type()==='warning')summary.warnings++})
  page.on('response',r=>{if(r.status()>=400&&issues.length<8)issues.push({stage,status:r.status()})})
  stage=staff?'admin-login-'+index:mobile?'h5-login':'web-login'
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'),{waitUntil:'domcontentloaded'})
  const user=page.locator('input[name=identifier]:visible').first()
  await user.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const login=credentials(auth)
  await user.fill(login.identifier)
  await page.locator('input[name=password]:visible').first().fill(login.password)
  const [resp]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert(resp.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage=staff?'workspace-'+index:mobile?'h5-shelf':'web-shelf'
  const [reply]=await Promise.all([page.waitForResponse(match(staff?admin:shelf)),page.goto(route,{waitUntil:'domcontentloaded'})])
  assert(reply.ok())
  const data=(await reply.json()).data
  if(staff)assert(blockedData(data))
  else assert(safe(data))
  await page.locator(staff?'[data-outline-admin]':'[data-outline-reader]').waitFor()
  return {page,data}
}
async function currentShelf(page) {
  const [reply]=await Promise.all([page.waitForResponse(match(shelf)),page.reload({waitUntil:'domcontentloaded'})])
  assert(reply.ok())
  const data=(await reply.json()).data
  assert(safe(data))
  return data
}
async function refresh(page) {
  const [reply]=await Promise.all([page.waitForResponse(match(admin)),page.locator('[data-outline-refresh]').click()])
  assert(reply.ok())
  return (await reply.json()).data
}
async function selectVersion(page,version){
  await page.locator('[data-outline-version]').click()
  const [res]=await Promise.all([page.waitForResponse(match(admin)),
    page.locator('[data-outline-version-option="'+version+'"]:visible').first().click()])
  assert(res.ok())
  const selected=(await res.json()).data
  assert.equal(selected.selected,version)
  return selected
}
const confirm=page=>page.locator('.el-message-box:visible .el-button--primary').last().click()
async function command(page,action) {
  stage=action
  const [write,read]=await Promise.all([
    page.waitForResponse(match(admin,'POST')),page.waitForResponse(match(admin)),
    (async()=>{await page.locator('[data-outline-command="'+action+'"]').click()
      if(action!=='SAVE')await confirm(page)})()
  ])
  assert.equal(write.status(),200)
  assert.equal(read.status(),200)
  const data=(await read.json()).data
  const receipt=(await write.json()).data
  assert.equal(receipt.version,data.selected)
  assert.equal(data.revision,receipt.revision)
  if(action==='SAVE'){
    const request=write.request()
    const key=await request.headerValue('idempotency-key')
    assert(key)
    const replay=await editor.call('POST',admin,request.postDataJSON(),[200],key)
    assert.deepEqual(receipt,replay)
  }
  return data
}
async function pick(page,section,index){
  await page.locator('[data-program-select="'+section+'"]').click()
  await page.locator('[data-program-entry="'+section+'-'+index+'"]:visible').first().click()
}
async function number(page,key,n) {
  const selector='[data-program-'+key+']'
  const input=page.locator(selector+' input,input'+selector).first()
  await input.fill(String(n))
  await input.blur()
  assert.equal(Number(await input.inputValue()),n)
}
async function field(page,key,value){
  const selector='[data-program-'+key+']'
  await page.locator(selector+' input,input'+selector).first().fill(value)
}
async function exportCopy(page){
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-outline-export]').click()])
  const body=JSON.parse(readFileSync(await download.path(),'utf8'))
  await download.delete()
  assert(blockedData(body))
  return body
}
async function chooseUnit(page) {
  await page.locator('[data-program-source]').click()
  await page.locator('[data-program-option="'+code+'"]:visible').first().click()
  await page.locator('[data-program-add-unit]').click()
}
async function remove(page,part) {
  await page.locator('[data-program-remove="'+part+'"]').click()
  await confirm(page)
}
async function edit(page,data){
  stage='create-program'
  assert.equal(data.programSources.length,271)
  assert.equal(new Set(data.programSources.map(s=>s.contentCode)).size,271)
  assert.equal(data.programSources.filter(s=>s.kind==='BASE').length,90)
  assert.equal(data.active,7)
  assert.equal(data.latest,8)
  assert.equal(data.versions.find(v=>v.version===7)?.digest,data.versions.find(v=>v.version===8)?.digest)
  assert.equal(data.program,undefined)
  const initial=await exportCopy(page)
  assert.deepEqual(initial.book,data.book)
  const words=data.book.chapters.flatMap(ch=>ch.lessons.flatMap(lesson=>lesson.words))
  assert.equal(words.length,450)
  assert.deepEqual(['forms','derivations','collocations','synonyms','examples'].map(key=>words.filter(w=>w[key].length>0).length),
    [450,304,450,414,450])
  await page.locator('[data-program-enable]').click()
  await page.locator('[data-program-count]').filter({hasText:/271.*271/}).waitFor()
  stage='create-transfer'
  await pick(page,'course',1)
  await pick(page,'unit',1)
  assert((await page.locator('[data-program-binding]').innerText()).includes(code))
  await remove(page,'unit')
  await page.locator('[data-program-add-course]').click()
  await field(page,'course-title','Temporary chapter check')
  await page.locator('[data-program-add-chapter]').click()
  await chooseUnit(page)
  assert((await page.locator('[data-program-binding]').innerText()).includes(code))
  await remove(page,'chapter')
  await remove(page,'course')
  await pick(page,'course',1)
  await chooseUnit(page)
  stage='reorder'
  await number(page,'position="unit"',1)
  await page.locator('[data-program-move="unit"]').click()
  await field(page,'course-title',title)
  await field(page,'unit-title',versionName)
  await number(page,'minutes',16)
  await page.locator('[data-program-before]').click()
  const previous=data.book.chapters[0].lessons[0].contentCode
  await page.locator('[data-program-prerequisite="'+previous+'"]:visible').first().click()
  await page.keyboard.press('Escape')
  await page.locator('[data-program-preview]').click()
  const panel=page.locator('[data-program-editor]')
  const preview=await panel.innerText()
  assert(preview.includes(versionName)&&preview.includes('16'))
  await panel.screenshot({path:join(folder,'editor.png')})
  await page.locator('[data-program-preview]').click()
  const copy=await exportCopy(page)
  assert.deepEqual(copy.book,initial.book)
  assert.equal(flatten(copy.program).length,271)
  const edited=copy.program.courses[1].chapters[0].lessons[0]
  assert.equal(edited.contentCode,code)
  assert.deepEqual(edited.prerequisites,[previous])
  assert.equal(edited.minutes,16)
  assert.equal(edited.title,versionName)
  const upload=page.locator('[data-outline-admin] input[type=file]')
  await upload.setInputFiles({name:'catalogue.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(copy))})
  await confirm(page)
  await page.locator('[data-outline-result].el-alert--success').waitFor()
  assert.deepEqual(await exportCopy(page),copy)
  const draft=await command(page,'SAVE')
  assert.deepEqual(draft.program,copy.program)
  assert.deepEqual(draft.book,initial.book)
  assert.equal(draft.latest,9)
  stage='negative-cases'
  const baseBody={action:'SAVE',version:draft.latest,expectedRevision:draft.revision,book:draft.book}
  await editor.call('POST',admin,baseBody,[409],randomUUID())
  const wrong=structuredClone(copy.program)
  wrong.courses[1].chapters[0].lessons[0].sourceDigest='b'.repeat(64)
  await editor.call('POST',admin,{...baseBody,program:wrong},[409],randomUUID())
  const cycle=structuredClone(copy.program)
  cycle.courses[0].chapters[0].lessons[0].prerequisites=[code]
  await editor.call('POST',admin,{...baseBody,program:cycle},[400],randomUUID())
  await editor.call('POST',admin,{action:'PUBLISH',version:draft.latest,expectedRevision:draft.revision},[403],randomUUID())
  assert.equal((await editor.call('GET',admin)).revision,draft.revision)
  summary.negative=4
  summary.exported=271
  return draft
}

const lesson=unit=>'[data-book-unit="'+unit+'"] [data-book-start]'
const slots=async page=>page.evaluate(()=>{
  const key=Object.keys(sessionStorage).find(name=>name.startsWith('workbook.hint.'))
  return key?JSON.parse(sessionStorage.getItem(key)):[]
})
async function prepareWeb(){
  const {page,data}=await open(4)
  stage='old-reading'
  assert.equal(data.version,7)
  assert.equal(data.program,undefined)
  await page.locator('[data-outline-books]').click()
  const [opened]=await Promise.all([page.waitForResponse(match(sessions,'POST')),page.locator(lesson(code)).click()])
  assert(opened.ok())
  const first=(await opened.json()).data
  assert(first.pin.contentCode===code&&first.status==='IN_PROGRESS'&&first.items.length===1)
  stage='first-answer'
  await page.locator('[data-book-option="0"]').click()
  const [graded]=await Promise.all([page.waitForResponse(match(sessions+'/'+first.sessionId+'/attempts','POST')),
    page.locator('[data-book-submit]').click()])
  assert(graded.ok())
  const receipt=(await graded.json()).data
  assert.equal(receipt.sessionId,first.sessionId)
  await page.locator('[data-book-review]').waitFor()
  const [next]=await Promise.all([page.waitForResponse(match(sessions,'POST')),page.locator('[data-book-next]').click()])
  const second=(await next.json()).data
  assert(second.status==='IN_PROGRESS'&&second.items.length===1&&second.pin.contentCode===code)
  await page.locator('[data-book-stem]').waitFor()
  assert.deepEqual(await slots(page),[first.sessionId,second.sessionId])
  summary.beforePublish=2
  return page
}
function ownerRows() {
  const rows=sql('assessment_service',"SELECT JSON_ARRAY(session_id,status,last_report_id,attempt_count) "+
    "FROM b10_assessment_session WHERE tenant_id='platform' AND SHA2(principal_id,256)='"+owner+
    "' AND mode='PRACTICE' AND content_code='"+code+"' AND LEFT(idempotency_key,14)='workbook-open-' ORDER BY started_at,session_id;")
  return rows?rows.split(/\r?\n/).map(row=>JSON.parse(row)):[]
}
async function resumeProof(edition) {
  const rows=ownerRows()
  assert(rows.length===2||rows.length===3)
  assert(rows.every(([id])=>/^asess_[a-f0-9]{32}$/.test(id)))
  assert.equal(rows[0][1],'ASSESSED')
  assert.equal(rows[0][3],1)
  assert(rows.slice(1).every(row=>row[1]==='IN_PROGRESS'&&row[3]===0))
  const detail=await learner.call('GET',shelf+'?version='+edition+'&contentCode='+code)
  assert(safe(detail))
  const scope=detail.workbook.lesson.content
  const path=resume+'?contentCode='+code+'&contentVersionId='+scope.contentVersionId
  const active=await learner.call('GET',path)
  assert.deepEqual(Object.keys(active).sort(),['contentCode','contentVersionId','sessions'])
  assert.deepEqual(active.sessions,rows.length===2?rows.map(row=>row[0]):[rows[2][0]])
  const old=await learner.call('GET',sessions+'/'+rows[0][0])
  const report=await learner.call('GET','/assessment/reports/'+old.reportId+'?include=review')
  assert.equal(old.reportId,rows[0][2])
  assert.equal(report.reportId,rows[0][2])
  assert.equal(report.review.status,'READY')
  assert.equal(report.review.items.length,1)
  assert.equal(Number(report.review.items[0].itemId),Number(detail.workbook.primaryQuestions[0].questionItemId))
  const current=await learner.call('GET',sessions+'/'+rows[1][0])
  assert.equal(current.status,'IN_PROGRESS')
  assert.equal(Number(current.items[0].itemId),Number(detail.workbook.primaryQuestions[1].questionItemId))
  assert.equal(sql('learning_service',"SELECT COUNT(*) FROM learning_verified_practice WHERE SHA2(principal_id,256)='"+owner+"';"),'0')
  return rows
}
async function inspect(page,mobile,choose=true){
  const side=mobile?'h5':'web'
  stage='combined-'+side
  await page.locator('[data-program-course="daily"]').waitFor()
  const first=page.locator('[data-program-unit]').first()
  const firstCode=await first.getAttribute('data-program-unit')
  assert(firstCode&&!firstCode.startsWith('lab.practice.workbook.'))
  await first.locator('[data-outline-open]').click()
  await page.locator('[data-outline-lesson="'+firstCode+'"]').waitFor()
  assert.equal(await page.locator('[data-outline-word]').count(),5)
  await page.locator('[data-outline-refresh]').click()
  await page.locator('[data-program-course="workbooks"]').click()
  const orders=await page.locator('[data-program-unit]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-program-unit')))
  assert.equal(orders.length,18)
  assert.equal(orders[0],code)
  assert.equal(orders[1],'lab.practice.workbook.a1.1')
  assert.equal(await page.locator('[data-program-chapter]').count(),6)
  assert((await first.innerText()).includes(versionName))
  assert((await first.innerText()).includes('16'))
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await first.screenshot({path:join(folder,side+'-active.png')})
  if(!choose)return
  stage='resume-offer-'+side
  const [lookup]=await Promise.all([page.waitForResponse(match(resume)),first.locator('[data-outline-open]').click()])
  assert.equal(lookup.status(),200)
  const body=(await lookup.json()).data
  assert.deepEqual(Object.keys(body).sort(),['contentCode','contentVersionId','sessions'])
  await page.locator('[data-book-offer]').waitFor()
  assert.equal(await page.locator('[data-book-stem]').count(),0)
  assert.equal(await page.locator('[data-book-review]').count(),0)
  await page.locator('[data-book-offer]').screenshot({path:join(folder,side+'-offer.png')})
  await page.locator('[data-book-continue]').click()
  await page.locator('[data-book-stem]').waitFor()
  assert.deepEqual(await slots(page),body.sessions)
  summary[side+'Resume']=body.sessions.length
}
function checkView(data) {
  assert.equal(data.version,9)
  assert.equal(data.chapters.flatMap(c=>c.lessons).length,90)
  assert.equal(flatten(data.program).length,271)
  assert.equal(data.program.courses[1].chapters[0].lessons[0].contentCode,code)
  assert.equal(data.program.courses[1].title,title)
  assert(safe(data))
}
async function showBoth(web){
  const rows=await resumeProof(9)
  if(web) {
    stage='same-tab'
    await web.reload({waitUntil:'domcontentloaded'})
    await web.locator('[data-book-stem]').waitFor()
    assert.deepEqual(await slots(web),rows.map(row=>row[0]))
    await web.locator('[data-book-page="0"]').click()
    await web.locator('[data-book-review]').waitFor()
    await web.locator('[data-book-close]').click()
    await inspect(web,false,false)
    await web.context().close()
    summary.sameTab=true
  }else{
    const desktop=await open(4)
    checkView(desktop.data)
    await inspect(desktop.page,false,mode!=='--readback')
    await desktop.page.context().close()
  }
  const {page,data}=await open(4,true)
  checkView(data)
  await inspect(page,true,true)
  if(rows.length===2) {
    stage='clear-local'
    assert.equal(await page.locator('[data-book-page]').count(),2)
    await page.locator('[data-book-page="0"]').click()
    await page.locator('[data-book-review]').waitFor()
    await page.locator('[data-book-back]').click()
    await page.locator('[data-book-discard]').click()
    await page.locator(lesson(code)).waitFor()
    await page.reload({waitUntil:'domcontentloaded'})
    await page.locator(lesson(code)).waitFor()
    assert.deepEqual(await slots(page),[])
    assert.equal(await page.locator('[data-book-offer],[data-book-stem]').count(),0)
    assert.deepEqual(await resumeProof(9),rows)
    if(mode!=='--readback'){
      stage='explicit-restart'
      await page.locator(lesson(code)).click()
      await page.locator('[data-book-offer]').waitFor()
      const [response]=await Promise.all([page.waitForResponse(match(sessions,'POST')),page.locator('[data-book-restart]').click()])
      const fresh=(await response.json()).data
      assert(fresh.status==='IN_PROGRESS' && !rows.some(row=>row[0]===fresh.sessionId))
      await page.locator('[data-book-stem]').waitFor()
      const after=await resumeProof(9)
      assert.equal(after.length,3)
      assert.deepEqual(after.slice(0,2),rows)
      summary.newRun=true
    }
  }
  await page.context().close()
}
async function promote(pages,version){
  const sequence=[['DRAFT','SUBMIT'],['SUBMITTED','APPROVE_FIRST'],['FIRST_APPROVED','APPROVE_FINAL'],['FINAL_APPROVED','PUBLISH']]
  for(const [i,[state,action]] of sequence.entries()){
    const view=await refresh(pages[i])
    assert.equal(view.latest,version)
    if(view.versions.find(v=>v.version===version).status!==state)continue
    if(i)assert.equal(await pages[i].locator('[data-program-add-course]').count(),0)
    const updated=await command(pages[i],action)
    assert.equal(updated.latest,version)
  }
  assert.equal((await learner.call('GET',shelf)).version,version)
}
async function verify(){
  assert.equal(verifyActors(sql,{requireAll:true}).verified,4)
  assert.equal(sql('content_service',"SELECT COUNT(*) FROM content_local_outline_version WHERE version_no<=8 AND program_hash IS NULL;"),'8')
  const snapshot=prior?readJson(proof):{fixture:alias,sources:materials(),history:oldBook()}
  if(!prior)writeFileSync(proof,JSON.stringify(snapshot),{flag:'wx',mode:0o600})
  assert.equal(snapshot.sources,materials())
  assert.equal(snapshot.history,oldBook())
  const cert=new X509Certificate(localCertificate())
  const pin=createHash('sha256').update(cert.publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({headless:true,channel:process.env.PHRASESTAR_BROWSER??'msedge',
    args:['--ignore-certificate-errors-spki-list='+pin]})
  let web
  stage='enroll'
  if(!prior)assert.equal(JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'15'],{timeout:120000})).result,'PASS')
  await person()
  await learner.call('GET',admin,undefined,[403])
  if(mode==='--readback'){
    await showBoth()
  }else {
    if(!prior || ownerRows().length===0)web=await prepareWeb()
    // No elevated role is held while waiting for other login traffic to clear.
    stage='login-window'
    await wait(62000)
    await privileges()
    const {page,data}=await open(0)
    assert(data.latest>=8 && data.latest<=10)
    const pages=[page]
    if(data.latest===8)await edit(page,data)
    else {
      const saved=await editor.call('GET',admin+'?version=9')
      assert.equal(saved.program.courses[1].chapters[0].lessons[0].title,versionName)
    }
    for(const index of [1,2,3])pages.push((await open(index)).page)
    const current=await editor.call('GET',admin)
    if(current.latest===9){
      await promote(pages,9)
      stage='read-and-resume'
      await showBoth(web)
      stage='review-window'
      await wait(62000)
      const historic=await selectVersion(page,7)
      assert(!historic.program)
      const copy=await command(page,'RESTORE')
      assert.equal(copy.latest,10)
      assert.deepEqual(copy.book,historic.book)
      assert(!copy.program)
    }
    const published=await editor.call('GET',admin)
    assert.equal(published.latest,10)
    const original=published.versions.find(v=>v.version===7)
    const backup=published.versions.find(v=>v.version===10)
    assert.equal(original.digest,backup.digest)
    if(backup.status!=='WITHDRAWN'){
      await promote(pages,10)
      const reverted=await learner.call('GET',shelf)
      assert.equal(reverted.version,10)
      assert(!reverted.program)
      await command(pages[3],'WITHDRAW')
      summary.withdrawn=(await learner.call('GET',shelf,undefined,[404]))!==undefined
    }
    const state=await editor.call('GET',admin)
    if(state.active===0){
      await selectVersion(pages[3],7)
      await command(pages[3],'ROLLBACK')
      const legacy=await learner.call('GET',shelf)
      assert.equal(legacy.version,7)
      assert(!legacy.program)
      summary.legacy=true
    }
    if((await editor.call('GET',admin)).active===7){
      await selectVersion(pages[3],9)
      await command(pages[3],'ROLLBACK')
    }
    for(const p of pages)await p.context().close()
  }
  stage='published-readback'
  checkView(await learner.call('GET',shelf))
  const rows=await resumeProof(9)
  assert.equal(rows.length,3)
  assert.equal(materials(),snapshot.sources)
  assert.equal(oldBook(),snapshot.history)
  const sqlProof=sql('content_service',"SELECT version_no,program_hash,SHA2(program_json,256) FROM content_local_outline_program WHERE version_no IN (9,10) ORDER BY version_no;")
  assert.equal(sqlProof.split(/\r?\n/).length,2)
  const books=sql('content_service',"SELECT COUNT(*),COUNT(DISTINCT payload_hash),MIN(JSON_LENGTH(JSON_EXTRACT(book_json,'$.chapters[*].lessons[*].words[*]'))) "+
    "FROM content_local_outline_version WHERE version_no BETWEEN 7 AND 10;")
  assert.deepEqual(books.split(/\s+/).map(Number),[4,1,450])
  summary.unchangedWords=450
  summary.pins=hash(sqlProof)
  summary.learner=hash(JSON.stringify(rows))
  assert.equal(summary.errors,0)
  assert.equal(summary.warnings,0)
  assert.equal(summary.blocked,0)
}
let failure
try{await verify()}catch(e){failure=e}
finally{
  await browser?.close().catch(()=>{})
  await Promise.allSettled([learner.finish(),editor.finish()])
  for(const undo of cleanup.reverse())try{undo()}catch(e){failure??=e}
  try{summary.restored=verifyActors(sql,{requireAll:true}).verified}catch(e){failure??=e}
}
if(failure){
  const line=failure.stack?.split('\n').find(s=>s.includes('local-program-browser.mjs:'))?.match(/:(\d+):\d+\)?$/)?.[1]
  console.error(JSON.stringify({result:'FAIL',...summary,stage,issues,name:failure.name,line,
     ownerStatus:learner.calls.at(-1)?.status,editorStatus:editor.calls.at(-1)?.status}))
  process.exitCode=1
}else console.log(JSON.stringify({result:'PASS',...summary}))
