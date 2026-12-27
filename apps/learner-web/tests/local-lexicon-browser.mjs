// L10/L53. New synthetic account on both browser surfaces. Keep only receipt summaries.
import {chromium} from 'playwright'
import {X509Certificate,createHash,randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdtempSync,lstatSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {localClient} from '../../../scripts/dev/local-learner.mjs'
import {localBrowserContext,loginUrl} from '../../../scripts/dev/local-browser-policy.mjs'
import {gatewayOrigin,learnerOrigin,localCertificate} from '../../../scripts/dev/local-iam.mjs'
import {root,readJson,safeDirectory,checkDocker,containers,run} from '../../../scripts/dev/windows/local.mjs'

const [mode,alias,...rest]=process.argv.slice(2)
const verifyAudio=mode==='--audio'
const read=mode==='--readback'||verifyAudio
assert(!rest.length && (read?/^dictionary-[a-f0-9]{10}$/.test(alias):mode==='--verify'&&!alias))
const user=alias??'dictionary-'+randomBytes(5).toString('hex')
const appDir=join(root,'.runtime/local-accounts')
const api=gatewayOrigin+'/api/v1',entries=api+'/vocab/library/entries'
const profile=localClient({correlate:true})
const evidence=mkdtempSync(join(tmpdir(),'lexicon-read-'))
const stats={user,mode,evidence,writes:0,blocked:0,errors:0,warnings:0,failures:[],views:[]}
const sha=s=>createHash('sha256').update(s).digest('hex')
const id=term=>'lv_'+sha('trial-en|'+term).slice(0,32)
let stage='start',browser,owner
const pack=readJson(join(root,'config/local-ports.json'))
const h5='http://'+pack.host+':'+pack.services['mobile-h5-dev'].port
assert.equal(h5,'http://127.0.0.1:18183')
checkDocker()
const db=containers(['mysql']).mysql.id
function facts(term) {
  assert(/^[a-f0-9]{64}$/.test(owner))
  const input="SELECT collection_status FROM b25_learning_library_entry WHERE SHA2(principal_id,256)='"+owner+
    "' AND item_type='VOCAB' AND item_id='"+id(term)+"';"
  return run('docker',['exec','-i',db,'sh','-ec','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB learning_service'],{input})
}
async function device(mobile) {
  const app=mobile?'h5':'web',origin=mobile?h5:learnerOrigin
  const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1280,height:900},
    hasTouch:mobile,reducedMotion:'reduce'},()=>stats.blocked++)
  // The normal vocabulary surface checks the closed legacy batch even
  // when the dictionary is requested. It must never issue any self-rated card.
  const batchUrl=api+'/learning/srs/batches'
  let batch=false
  await context.route(batchUrl+'**',route=>{
    const req=route.request(),url=req.url()
    if(!batch && req.method()==='POST' && req.headers()['idempotency-key']
      && (url===batchUrl || mobile && /^\?contentLocale=[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(url.slice(batchUrl.length)))) {
      const b=req.postDataJSON()
      if(Object.keys(b).sort().join()==='dailyNewTarget,localDate,maxDailyReview,scheduleType,timezone'
        && b.dailyNewTarget===20 && b.maxDailyReview===50 && b.scheduleType==='DAILY'
        && b.localDate===new Date().toISOString().slice(0,10)
        && ['Asia/Shanghai',Intl.DateTimeFormat().resolvedOptions().timeZone].includes(b.timezone)){
        batch=true
        return route.continue()
      }
    }
    return route.fallback()
  })
  await context.route(entries+'**',async route=>{
    const r=route.request()
    if(!read&&r.headers()['idempotency-key']){
      if(r.url()===entries&&r.method()==='POST'){
        const body=r.postDataJSON()
        if(body?.itemType==='VOCAB'&&body.sourceType==='DICTIONARY'&&body.collectionStatus==='NEW_WORD' &&
          [id('office'),id('borrow')].includes(body.vocabularyId)&&Object.keys(body).length===4){
          stats.writes++;return route.continue()
        }
      }
      if(mobile&&r.method()==='DELETE'&&r.url().startsWith(entries+'/')&&/^[1-9][0-9]*$/.test(r.url().slice(entries.length+1))){
        stats.writes++;return route.continue()
      }
    }
    return route.fallback()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(25000)
  page.on('requestfailed',r=>{
    const u=new URL(r.url())
    if(![origin,api.split('/api/')[0]].includes(u.origin))return
    const route=u.pathname.split('/').slice(0,8).map(s=>/^[a-z0-9-]{0,18}$/.test(s)?s:'_').join('/')
    ;(stats.interrupted??=[]).push({method:r.method(),route})
  })
  page.on('pageerror',()=>stats.errors++)
  page.on('console',v=>{if(v.type()==='warning')stats.warnings++;if(v.type()==='error')stats.errors++})
  page.on('response',r=>{
    if(r.status()<400)return
    const rid=r.headers()['x-request-id']
    const route=new URL(r.url()).pathname.split('/').slice(0,5).map(s=>/^[a-z0-9-]{0,18}$/.test(s)?s:'_').join('/')
    stats.failures.push({status:r.status(),method:r.request().method(),route,requestId:/^req[-_][a-f0-9]{32}$/.test(rid)?rid:null})
  })
  stage=app+' login'
  await page.goto(origin+(mobile?'/#/pages/login/login':'/login'))
  const field=page.locator('input[name=identifier]:visible').first()
  await field.waitFor()
  const file=join(appDir,user+'.json')
  safeDirectory(appDir)
  const info=lstatSync(file)
  assert(info.isFile()&&info.size<1024&&info.nlink===1)
  const creds=readJson(file)
  assert(creds.identifier.startsWith('lab-'+user+'-')&&creds.identifier.endsWith('@local.invalid'))
  assert.equal(new URL(page.url()).origin,origin)
  await field.fill(creds.identifier)
  await page.locator('input[name=password]:visible').first().fill(creds.password)
  const [signed]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
  assert.equal(signed.status(),200)
  await page.waitForFunction(()=>!location.href.includes('/login'))
  await page.waitForLoadState('networkidle')
  stage=app+' dictionary'
  const url=origin+(mobile?'/#/pages/b2-vocabulary/b2-vocabulary':'/vocabulary')+'?localLexicon=1'
  const [projected]=await Promise.all([
    page.waitForResponse(r=>r.url().split('?')[0]===batchUrl&&r.request().method()==='POST'),
    page.goto(url,{waitUntil:'domcontentloaded'})
  ])
  assert(batch && projected.ok())
  const legacy=await projected.json()
  assert(sha(legacy.principalId)===owner && legacy.status==='RECOVERY_REQUIRED'
    && legacy.reasonCode==='UNTRUSTED_REVIEW_EVIDENCE' && !legacy.cards.length && !legacy.items.length)
  const panel=page.locator('[data-lexicon]:visible').first()
  await panel.waitFor()
  if(await panel.locator('[data-lex-show]').isVisible())await panel.locator('[data-lex-show]').click()
  const count=panel.locator('[data-lex-count]')
  await count.waitFor()
  assert((await count.innerText()).includes('5000'))
  const shot=async label=>{
    const width=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth])
    assert(width[0]<=width[1]+1)
    await panel.screenshot({path:join(evidence,app+'-'+label+'.png'),animations:'disabled'})
  }
  async function search(term) {
    stage=app+' lookup '+term
    const box=panel.locator('input').first()
    await box.fill(term)
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().startsWith(api+'/content/learner/lexicon/search?') &&
      new URL(r.url()).searchParams.get('q')===term),panel.locator('[data-lex-go]').click()])
    assert(response.ok())
    if(term==='zzznomatch'){await panel.locator('[data-lex-empty]').waitFor();return}
    await panel.locator('[data-lex-word="'+term+'"]').click()
    await panel.locator('[data-lex-meaning]').waitFor()
    assert.equal(await panel.locator('[data-lex-example]').count(),2)
    if(term==='office')assert((await panel.innerText()).includes('officer'))
    if(term==='borrow')assert((await panel.innerText()).includes('lend'))
  }
  async function add(term) {
    await search(term)
    stage=app+' add'
    await panel.locator('[data-lex-save]').click()
    await panel.locator('[data-lex-saved]').waitFor()
    assert.equal(facts(term),'NEW_WORD')
    await panel.locator('[data-lex-voice]').click()
    await panel.locator('[data-lex-audio]').waitFor()
    await shot(term)
    await panel.locator('[data-lex-back]').click()
  }
  async function recall(term,remove) {
    stage=app+' recall '+term
    await panel.locator('[data-lex-notebook]').click()
    await panel.locator('[data-lex-word="'+term+'"]').click()
    await panel.locator('[data-lex-reveal]').waitFor()
    assert.equal(await panel.locator('[data-lex-meaning],[data-lex-example]').count(),0)
    await panel.locator('[data-lex-reveal]').click()
    await panel.locator('[data-lex-meaning]').waitFor()
    await panel.locator('[data-lex-saved]').waitFor()
    if(verifyAudio){
      stage=app+' authorized word audio'
      const [clip]=await Promise.all([page.waitForResponse(r=>r.url().startsWith(api+'/media/local-skill-audio/')
        &&r.request().method()==='GET'), panel.locator('[data-lex-voice]').click()])
      assert.equal(clip.status(),200)
      assert.match(clip.headers()['cache-control'],/no-store/)
      const data=(await clip.json()).data
      assert.equal(data.contentDigest,sha(term))
      assert.equal(data.clipId,sha('LOCAL_SKILL_AUDIO_V1|WORD|'+id(term)+'|'+sha(term)))
      const bytes=Buffer.from(data.wavBase64,'base64')
      assert.equal(bytes.readUInt32LE(24),22050)
      assert.equal(bytes.readUInt16LE(34),16)
      let peak=0
      for(let i=44;i<bytes.length;i+=2)peak=Math.max(peak,Math.abs(bytes.readInt16LE(i)))
      assert(peak>256)
      await panel.locator('[data-lex-audio=spoken]').waitFor()
      ;(stats.audio??=[]).push({app,peak,frames:(bytes.length-44)/2})
    }
    await shot('recall')
    if(remove){
      stage=app+' remove'
      await panel.locator('[data-lex-save]').click()
      await panel.locator('[data-lex-saved]').waitFor({state:'hidden'})
      assert.equal(facts(term),'REMOVED')
    }
    await panel.locator('[data-lex-back]').click()
  }
  async function iterate() {
    stage=app+' page'
    const before=await panel.locator('[data-lex-word]').first().getAttribute('data-lex-word')
    await panel.locator('[data-lex-next]').click()
    await panel.locator('[data-lex-prev]').waitFor()
    assert.notEqual(before,await panel.locator('[data-lex-word]').first().getAttribute('data-lex-word'))
    await panel.locator('[data-lex-prev]').click()
    await panel.locator('[data-lex-word="'+before+'"]').waitFor()
    await shot('list')
  }
  stats.views.push(app)
  return {panel,search,add,recall,iterate}
}
try {
  if(!read){
    stage='first day'
    const setup=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',user,'15'],{timeout:180000}))
    assert.equal(setup.result,'PASS')
    assert(setup.tasks>0)
  }
  await profile.start(user)
  owner=sha((await profile.call('GET','/iam/principal/me')).principalId)
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey.export({format:'der',type:'spki'})).digest('base64')
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
  const web=await device(false)
  await web.iterate()
  if(!read){await web.search('zzznomatch');await web.add('office');await web.add('borrow')}
  await web.recall('office',false)
  const phone=await device(true)
  await phone.iterate()
  if(!read)await phone.recall('borrow',true)
  await phone.recall('office',false)
  assert.equal(facts('office'),'NEW_WORD')
  assert.equal(facts('borrow'),'REMOVED')
  assert.equal(stats.writes,read?0:3)
  assert.equal(stats.failures.length+stats.errors+stats.blocked+stats.warnings,0)
  console.log(JSON.stringify({result:'PASS',...stats}))
} catch(err) {
  console.error(JSON.stringify({result:'FAIL',...stats,stage,kind:err.name,line:err.stack?.match(/local-lexicon-browser[.]mjs:(\d+)/)?.[1]}))
  process.exitCode=1
} finally {await browser?.close();await profile.finish()}
