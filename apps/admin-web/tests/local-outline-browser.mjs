// L10-03 / L10-04. Edits only a new outline in the isolated local workspace.
// No original course commands, answer writes or study-plan writes are allowed.
import assert from 'node:assert/strict'
import { createHash,randomUUID,X509Certificate } from 'node:crypto'
import { lstatSync,mkdtempSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { checkDocker,containers,root,run,readJson,safeDirectory } from '../../../scripts/dev/windows/local.mjs'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import { localBrowserContext,loginUrl } from '../../../scripts/dev/local-browser-policy.mjs'
import { gatewayOrigin,localCertificate } from '../../../scripts/dev/local-iam.mjs'
import { buildCurriculum } from '../../../scripts/content/local-curriculum.mjs'
import { reviseOutline,supplementOutline,wordFamilies } from '../../../scripts/content/outline-word-families.mjs'

const readback=['--readback','--read-families'].includes(process.argv[2])
const revision=process.argv[2]==='--revise'
const families=revision||['--supplement','--read-families'].includes(process.argv[2])
const checkDigest=readback&&families&&process.argv[4]
if(checkDigest)assert.match(checkDigest,/^[a-f0-9]{64}$/)
if(readback||families) assert(process.argv.length===(checkDigest?5:4)&&/^[1-9][0-9]{0,6}$/.test(process.argv[3]))
else assert.deepEqual(process.argv.slice(2),['--verify'])
checkDocker()
const mysql=containers(['mysql']).mysql
assert.ok(mysql?.healthy)
const sql=input=>run('docker',['exec','-i',mysql.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B --default-character-set=utf8mb4 content_service'],{input})
const hash=value=>createHash('sha256').update(value).digest('hex')
function sourceHash() {
  const rows=sql("SELECT c.content_code,v.content_version_id,v.state_version,v.status,v.copyright_status,SHA2(v.payload_json,256) "+
    "FROM content_definition c JOIN content_version v ON c.current_published_version_id=v.content_version_id "+
    "WHERE c.tenant_id='platform' AND c.content_code LIKE 'lab.practice.%' AND c.content_code NOT LIKE 'lab.practice.workbook.%' "+
    "AND v.rights_source_code='LOCAL-SYNTHETIC-COURSE-V1' ORDER BY c.content_code;")
  assert.equal(rows.trim().split(/\r?\n/).length,90)
  return hash(rows)
}
const {host,services}=readJson(join(root,'config/local-ports.json'))
assert.equal(host,'127.0.0.1')
const editor='/admin/content-commands/curriculum/outline'
const shelf='/content/learner/curriculum/outline'
const api=path=>gatewayOrigin+'/api/v1'+path
const aliases=['lab-course-author','lab-course-first','lab-course-final','lab-course-publisher','shop-lab']
const expected=[['SAVE','SUBMIT'],['APPROVE_FIRST'],['APPROVE_FINAL'],['PUBLISH'],[]]
const counters={blocked:0,errors:0,warnings:0,posts:0}
const failures=[]
const output=mkdtempSync(join(tmpdir(),'phrasestar-outline-'))
const curriculum=buildCurriculum()
const sentence='The school office is near the blue gate.'
const lexical={forms:'offices',derivations:'officer',collocations:'school office',synonyms:'workplace',examples:sentence}
const actors=aliases.map(()=>localClient())
const [author,first,final,publisher,learner]=actors
let browser,stage='setup',edition,initialHash
let coverage,baseWords,outlineDigest
const catalog=families?wordFamilies():undefined
function familyCheck(words){
  for(const entry of words){
    const notes=catalog.get(entry.headword)
    assert.ok(notes)
    for (const key of ['forms','derivations','synonyms']) assert.deepEqual(entry[key],notes[key])
  }
}
function previousHash(through) {
  assert(Number.isSafeInteger(through)&&through>0)
  return hash(sql('SELECT version_no,payload_hash,SHA2(book_json,256) FROM content_local_outline_version WHERE version_no<='+through+' ORDER BY version_no;'))
}
const usage=words=>words.map(({headword,examples,collocations})=>({headword,examples,collocations}))
function familyRows() {
  const raw=sql('SELECT HEX(book_json) FROM content_local_outline_version WHERE version_no='+edition+';')
  const stored=JSON.parse(Buffer.from(raw,'hex').toString('utf8')).chapters.flatMap(row=>row.lessons.flatMap(unit=>unit.words))
  assert.equal(stored.length,450)
  assert.equal(new Set(stored.map(w=>w.headword)).size,450)
  familyCheck(stored)
  if(baseWords)assert.deepEqual(usage(stored),baseWords)
  return Object.fromEntries(Object.keys(lexical).map(name=>[name,stored.filter(w=>w[name].length>0).length]))
}
function credentials(alias) {
  assert.ok(aliases.includes(alias))
  const dir=join(root,'.runtime','local-accounts')
  safeDirectory(dir)
  const text=suffix=>{
    const file=join(dir,alias+suffix)
    const info=lstatSync(file)
    assert.ok(info.isFile() && info.nlink===1 && info.size<4096)
    return readFileSync(file,'utf8')
  }
  const {identifier,password}=JSON.parse(text('.json'))
  assert.ok(new RegExp('^lab-'+alias+'-[a-f0-9]{10}@local[.]invalid$').test(identifier)
    && identifier===text('.registered') && typeof password==='string' && password.length>20)
  return {identifier,password}
}
function match(path,method='GET'){
  return response=>response.url().split('?')[0]===api(path) && response.request().method()===method
}
function checked(response) {
  assert.ok(response.ok())
  return response
}
async function open(index,mobile=false) {
  const admin=index<4
  stage=mobile?'h5-login':admin?'staff-login-'+index:'web-login'
  const key=admin?'admin-web-dev':mobile?'mobile-h5-dev':'learner-web-dev'
  const origin='http://'+host+':'+services[key].port
  const context=await localBrowserContext(browser,origin,{viewport:mobile?{width:390,height:844}:{width:1360,height:920},
    hasTouch:mobile,reducedMotion:'reduce',acceptDownloads:admin},()=>counters.blocked++)
  await context.route('**/*',route=>{
    const req=route.request()
    if(admin && req.method()==='POST' && req.url()===api(editor) && expected[index].includes(req.postDataJSON().action)){
      counters.posts++
      return route.continue()
    }
    return route.fallback()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror',()=>counters.errors++)
  page.on('console',entry=>{
    if(entry.type()==='error') counters.errors++
    if(entry.type()==='warning') counters.warnings++
  })
  page.on('response',response=>{
    if(response.status()>=400 && failures.length<10) failures.push({stage,status:response.status()})
  })
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'),{waitUntil:'domcontentloaded'})
  const field=page.locator('input[name=identifier]:visible').first()
  await field.waitFor()
  assert.equal(new URL(page.url()).origin,origin)
  const {identifier,password}=credentials(aliases[index])
  await field.fill(identifier)
  await page.locator('input[name=password]:visible').first().fill(password)
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert.ok(login.ok())
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage=mobile?'h5-reader':admin?'workspace-'+index:'web-reader'
  const target=origin+(admin?'/dashboard':mobile?'/#/pages/learn/learn':'/courses')+'?localOutline=1'
  const [reply]=await Promise.all([page.waitForResponse(match(admin?editor:shelf)).then(checked),
    page.goto(target,{waitUntil:'domcontentloaded'})])
  const data=(await reply.json()).data
  await page.locator(admin?'[data-outline-admin]':'[data-outline-reader]').waitFor()
  return {page,data}
}
async function shot(page,name) {
  await page.waitForLoadState('networkidle')
  assert.equal(await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(),0)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await page.screenshot({path:join(output,name+'.png'),animations:'disabled'})
}
async function submit(page,action) {
  stage=action
  const [receipt,view]=await Promise.all([
    page.waitForResponse(match(editor,'POST')).then(checked),page.waitForResponse(match(editor)).then(checked),
    (async()=>{
      await page.locator('[data-outline-command="'+action+'"]').click()
      if(action!=='SAVE') await page.locator('.el-message-box:visible .el-button--primary').click()
    })()
  ])
  const saved=(await receipt.json()).data
  assert.equal(saved.version,(await view.json()).data.selected)
  return saved
}
async function download(page) {
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-outline-export]').click()])
  const copy=JSON.parse(readFileSync(await file.path(),'utf8'))
  await file.delete()
  return copy
}
async function editorial() {
  const {page,data}=await open(0)
  stage='import-candidate'
  const input=page.locator('[data-outline-admin] input[type=file]')
  let candidate={curriculum}
  if(families){
    stage='supplement-active-copy'
    assert.equal(data.active,Number(process.argv[3]))
    const current=data.versions.find(row=>row.version===data.active)
    const latest=data.versions.find(row=>row.version===data.latest)
    assert(current.status==='PUBLISHED' && ['ARCHIVED','PUBLISHED'].includes(latest.status))
    assert.equal(data.selected,data.latest)
    assert.equal(current.digest,latest.digest)
    const source=await download(page)
    assert.deepEqual(source.book,data.book)
    baseWords=usage(source.book.chapters.flatMap(c=>c.lessons.flatMap(l=>l.words)))
    const {book,added,covered,corrected}=(revision?reviseOutline:supplementOutline)(source)
    if(revision)assert.equal(corrected,9)
    else assert(added.forms>0)
    assert.equal(covered.forms,450)
    familyCheck(book.chapters.flatMap(row=>row.lessons.flatMap(unit=>unit.words)))
    for(const [name,text] of Object.entries(lexical))assert.deepEqual(book.chapters[0].lessons[0].words[0][name],[text])
    candidate={book}
  }
  await input.setInputFiles({name:'candidate.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(candidate))})
  await page.locator('[data-outline-result].el-alert--success').waitFor()
  stage='word-guard'
  const forms=page.locator('[data-outline-field="forms"] textarea, textarea[data-outline-field="forms"]').first()
  await forms.fill('offices\nOFFICES')
  await forms.blur()
  await page.locator('[data-outline-admin] .el-form-item__error').first().waitFor()
  await page.locator('[data-outline-command="SAVE"]').click()
  await page.locator('[data-outline-result].el-alert--warning').waitFor()
  assert.equal(counters.posts,0)
  for(const [name,text] of Object.entries(lexical)){
    const field=page.locator('[data-outline-field="'+name+'"] textarea, textarea[data-outline-field="'+name+'"]').first()
    await field.fill(text)
    await field.blur()
  }
  stage='copy'
  const copy=await download(page)
  if(families)assert.deepEqual(copy,candidate)
  const units=copy.book.chapters.flatMap(row=>row.lessons)
  assert.equal(units.length,90)
  assert.equal(units[0].contentCode,'lab.practice.gate')
  assert.equal(units[0].words[0].headword,'office')
  for(const [name,text] of Object.entries(lexical)) {
    stage='export-'+name
    assert.deepEqual(units[0].words[0][name],[text])
  }
  stage='binding'
  assert.equal(new Set(units.flatMap(unit=>unit.skills.flatMap(skill=>skill.questionIds))).size,1890)
  assert.ok(units.every(unit=>unit.words.length===5 && unit.skills.length===7 && unit.skills[6].evidenceBlocks.length===3))
  assert.equal(units.flatMap(unit=>unit.words).filter(word=>word.examples.length && word.collocations.length).length,450)
  assert.ok(!/correctOption|answerRule|readingRuleSeal/.test(JSON.stringify(copy)))
  await forms.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}))
  await shot(page,'word-editor')
  await page.locator('[data-outline-admin]').evaluate(node=>node.scrollIntoView({block:'start',behavior:'instant'}))
  await submit(page,'SAVE')
  edition=data.latest+1
  await page.locator('[data-outline-command="SUBMIT"]').waitFor()
  assert.deepEqual(await download(page),copy)
  stage='reimport'
  await input.setInputFiles({name:'outline.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(copy))})
  await page.locator('[data-outline-command="SUBMIT"]').waitFor()
  assert.deepEqual(await download(page),copy)
  await shot(page,'author')
  await submit(page,'SUBMIT')
  await page.context().close()
  for(const [i,action] of [[1,'APPROVE_FIRST'],[2,'APPROVE_FINAL'],[3,'PUBLISH']]){
    const current=await open(i)
    assert.equal(current.data.selected,edition)
    assert.deepEqual(current.data.book,copy.book)
    assert.equal(await current.page.locator('[data-outline-command="SAVE"]').count(),0)
    await submit(current.page,action)
    await current.page.context().close()
  }
  return copy.book
}
async function reader(mobile) {
  const {page,data}=await open(4,mobile)
  assert.equal(data.version,edition)
  const expectedCodes=curriculum.tracks.find(t=>t.goal==='DAILY_ENGLISH').lessonIds.map(id=>id.replace(/^local\.en\./,'lab.practice.'))
  assert.deepEqual(data.chapters.flatMap(ch=>ch.lessons.map(unit=>unit.contentCode)),expectedCodes)
  const secret=/answerRule|correctOption|readingRuleSeal|sourceDigest|questionIds|itemCode|reviewer|editorHash/
  assert.ok(!secret.test(JSON.stringify(data)))
  const unit=page.locator('[data-outline-unit]').first()
  assert.equal(await unit.getAttribute('data-outline-unit'),expectedCodes[0])
  await shot(page,mobile?'h5-list':'web-list')
  const [response]=await Promise.all([page.waitForResponse(match(shelf)).then(checked),unit.locator('[data-outline-open]').click()])
  const selected=(await response.json()).data
  assert.ok(!secret.test(JSON.stringify(selected)))
  assert.equal(selected.version,edition)
  assert.equal(selected.lesson.contentCode,expectedCodes[0])
  for(const [name,text] of Object.entries(lexical)) assert.deepEqual(selected.lesson.words[0][name],[text])
  assert.deepEqual(selected.lesson.paragraphs,curriculum.lessons[0].article.blocks.map(b=>b.text))
  await page.locator('[data-outline-word]').first().waitFor()
  assert.equal(await page.locator('[data-outline-word]').count(),5)
  if(families){
    familyCheck(selected.lesson.words)
    for(const [i,word] of selected.lesson.words.entries()) {
      const rendered=await page.locator('[data-outline-word]').nth(i).innerText()
      for(const text of [...word.forms,...word.derivations,...word.synonyms]) assert(rendered.includes(text))
    }
  }
  const displayed=await page.locator('[data-outline-word]').first().innerText()
  for(const value of Object.values(lexical)) assert.ok(displayed.includes(value))
  await shot(page,mobile?'h5-lesson':'web-lesson')
  stage=mobile?'h5-last-lesson':'web-last-lesson'
  await Promise.all([page.waitForResponse(match(shelf)).then(checked),page.locator('[data-outline-refresh]').click()])
  await page.locator('[data-outline-level="B1"]').first().click()
  const last=page.locator('[data-outline-unit]').last()
  assert.equal(await last.getAttribute('data-outline-unit'),expectedCodes.at(-1))
  const button=last.locator('[data-outline-open]')
  await button.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}))
  await shot(page,mobile?'h5-last':'web-last')
  const [lastReply]=await Promise.all([page.waitForResponse(match(shelf)).then(checked),button.click()])
  const final=(await lastReply.json()).data.lesson
  assert.equal(final.contentCode,expectedCodes.at(-1))
  assert.ok(final.words.every(row=>row.examples.length && row.collocations.length))
  if(families){
    familyCheck(final.words)
    const lastWord=page.locator('[data-outline-word]').last()
    await lastWord.getByText(final.words.at(-1).forms[0],{exact:false}).first().waitFor()
    await lastWord.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}))
    await page.waitForLoadState('networkidle')
    await shot(page,mobile?'h5-last-families':'web-last-families')
    stage=mobile?'h5-final-text':'web-final-text'
    assert(await lastWord.evaluate(node=>{
      const finalLine=node.lastElementChild
      const {left,right,bottom,top}=finalLine.getBoundingClientRect()
      return top>=0 && bottom<=innerHeight && finalLine.contains(document.elementFromPoint((left+right)/2,bottom-3))
    }))
  }
  await page.context().close()
}
async function restore(book) {
  stage='restart-sessions'
  for(const [index,alias] of aliases.entries()) await actors[index].start(alias)
  await learner.call('GET',editor,undefined,[403])
  const live=await author.call('GET',editor)
  assert.ok(live.latest===edition && live.active===edition)
  let revision=live.revision
  const send=async (who,action,version,extra={},accepted=[200],key=randomUUID())=>{
    const result=await who.call('POST',editor,{action,version,expectedRevision:revision,...extra},accepted,key)
    if(accepted[0]===200) revision=result.revision
    return result
  }
  stage='invalid-outline'
  for(const [change,code] of [
    [row=>row.prerequisites=['lab.practice.missing'],400],
    [row=>row.prerequisites=['lab.practice.cafe'],400],
    [row=>row.skills[0].questionIds[1]=row.skills[0].questionIds[0],409],
    [row=>row.words[0].headword='another',409],
    [row=>row.words[0].forms=['name','NAME'],400],
    [row=>row.words[0].examples=['a','b','c','d'],400],
    [row=>row.words[0].synonyms=['<invalid>'],400],
    [row=>row.allowsLearning=true,400],
  ]){
    const clone=structuredClone(book)
    change(clone.chapters[0].lessons[0])
    await send(author,'SAVE',edition,{book:clone},[code])
  }
  stage='restore'
  const key=randomUUID()
  const request={action:'RESTORE',expectedRevision:revision,version:edition}
  const changed=await send(author,'RESTORE',edition,{},[200],key)
  const duplicate=await author.call('POST',editor,request,[200],key)
  assert.deepEqual(duplicate,changed)
  await author.call('POST',editor,request,[409])
  const draft=changed.version
  assert.equal(draft,edition+1)
  assert.equal(changed.active,edition)
  assert.deepEqual((await author.call('GET',editor+'?version='+draft)).book,book)
  assert.deepEqual((await author.call('GET',editor+'?version='+edition)).book,book)
  await send(publisher,'PUBLISH',draft,{},[409])
  await send(author,'SUBMIT',draft)
  await send(author,'APPROVE_FIRST',draft,{},[403])
  await send(first,'APPROVE_FIRST',draft)
  await send(final,'APPROVE_FINAL',draft)
  await send(publisher,'PUBLISH',draft)
  stage='pin-stale'
  await learner.call('GET',shelf+'?version='+edition+'&contentCode=lab.practice.gate',undefined,[409])
  stage='rollback'
  await send(publisher,'ROLLBACK',edition)
  assert.equal((await learner.call('GET',shelf)).version,edition)
  assert.equal(+sql("SELECT COUNT(*) FROM content_local_outline_version WHERE version_no IN ("+edition+','+draft+") AND payload_hash='"+hashChecked(changed.digest)+"';"),2)
  assert.equal(+sql('SELECT COUNT(DISTINCT actor_hash) FROM content_local_outline_action WHERE version_no='+edition+';'),4)
}
function hashChecked(value) { assert.match(value,/^[a-f0-9]{64}$/);return value }

try {
  initialHash=sourceHash()
  const through=families?Number(sql("SELECT latest_version FROM content_local_outline WHERE tenant_id='platform';")):0
  const prior=families?previousHash(through):undefined
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin]})
  if(readback)edition=Number(process.argv[3])
  const book=readback?null:await editorial()
  await reader(false)
  await reader(true)
  if(readback)assert.equal(counters.posts,0)
  else await restore(book)
  if(families) {
    assert.equal(previousHash(through),prior)
    coverage=familyRows()
    assert.deepEqual(coverage,{forms:450,derivations:304,collocations:450,synonyms:414,examples:450})
    outlineDigest=hash(initialHash+previousHash(edition+1))
    if(checkDigest)assert.equal(outlineDigest,checkDigest)
  }
  assert.equal(sourceHash(),initialHash)
  assert.equal(counters.blocked,0)
  assert.equal(counters.errors,0)
  if(readback)console.log(JSON.stringify({result:'PASS',scope:'outline-readback',edition,units:90,
    web:true,h5:true,sourceUntouched:true,coverage,outlineDigest,output,...counters}))
  else console.log(JSON.stringify({result:'PASS',scope:'independent-outline',edition,sourceUntouched:true,chapters:3,
    units:90,words:450,questions:1890,independentActors:4,stalePin:409,restore:true,rollback:true,coverage,outlineDigest,output,...counters}))
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',stage,output,edition,...counters,failures,error:error.name,
    calls:actors.map(c=>c.calls.at(-1)?.status),line:error.stack?.split('\n').find(s=>s.includes('local-outline-browser.mjs:'))}))
  process.exitCode=1
} finally {
  if(browser) await browser.close()
  const cleanup=await Promise.allSettled(actors.map(c=>c.finish()))
  if(cleanup.some(r=>r.status==='rejected')) process.exitCode=1
}
