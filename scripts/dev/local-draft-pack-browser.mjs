// L23 private draft readback through the real admin list, never publish or edit.
import {chromium} from 'playwright'
import {createHash,X509Certificate} from 'node:crypto'
import {mkdirSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {localCertificate,gatewayOrigin} from './local-iam.mjs'
import {loginUrl,localBrowserContext} from './local-browser-policy.mjs'
import {plan} from '../content/reviewed-intake.mjs'
assert.deepEqual(process.argv.slice(2),['--verify'])
const origin='http://127.0.0.1:18181'
const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({type:'spki',format:'der'})).digest('base64')
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]})
const folder='.runtime/local-browser/pack'
mkdirSync(folder,{recursive:true})
const errors=[],evidence=[]
let stage='sign-in'
try{
  const actor=JSON.parse(readFileSync('.runtime/local-accounts/editor.json','utf8'))
  assert(/^lab-editor-[a-f0-9]{10}@local[.]invalid$/.test(actor.identifier))
  const context=await localBrowserContext(browser,origin,{viewport:{width:1400,height:960},locale:'zh-CN'},()=>errors.push('blocked'))
  const page=await context.newPage()
  page.on('pageerror',()=>errors.push('page'))
  page.on('console',m=>{if(m.type()==='error')errors.push('console')})
  await page.goto(origin+'/login')
  assert.equal(new URL(page.url()).origin,origin)
  await page.locator('input[name=identifier]:visible').first().fill(actor.identifier)
  await page.locator('input[name=password]:visible').first().fill(actor.password)
  const [auth]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click()])
  assert.equal(auth.status(),200)
  await page.waitForURL(url=>!url.pathname.includes('login'))
  await page.waitForLoadState('networkidle')
  for(const [kind,part,route] of [['workbook','a1-01','items'],['dictionary','essentials-04','lexemes'],
    ['usage','a1','lexemes']]) {
    stage=kind
    const pack=plan(kind,part)
    const code=pack.proof.contentCode
    const expected=pack.batches.flatMap(b=>b.items.map(i=>i.lexeme?.headword??i.item.stem))
    const filter=r=>{
      const url=new URL(r.url())
      return url.origin===gatewayOrigin&&url.pathname==='/api/v1/admin/content-commands'
        &&url.searchParams.get('packCode')===code&&r.request().method()==='GET'&&r.status()!==401
    }
    let next=false
    let pages=0
    do{
      const [reply]=await Promise.all([page.waitForResponse(filter),next?
        page.getByRole('button',{name:'加载更多'}).first().click():page.goto(origin+'/'+route+'?localPack='+code)])
      stage=kind+'-page-'+(pages+1)+'-http-'+reply.status()
      assert.equal(reply.status(),200)
      const result=await reply.json()
      assert(Array.isArray(result.data))
      assert(result.data.length>0 && result.data.length<=50)
      next=!!result.meta.nextCursor
      assert(++pages<=Math.ceil(expected.length/50))
    }while(next)
    await page.locator('[data-draft-pack]').filter({hasText:code}).waitFor()
    await page.waitForFunction(count=>document.querySelectorAll('.el-table__body tbody tr.el-table__row').length===count,expected.length)
    const rendered=await page.locator('.el-table__body').first().textContent()
    assert(expected.every(text=>rendered.includes(text)))
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await page.screenshot({path:folder+'/'+kind+'.png',animations:'disabled'})
    evidence.push({kind,pages,read:expected.length})
  }
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({result:'PASS',evidence}))
} catch(error){
  console.error(JSON.stringify({result:'FAIL',stage,errors,name:error.name,line:error.stack?.split('\n').find(s=>s.includes('local-draft-pack-browser.mjs:'))}))
  process.exitCode=1
} finally {await browser.close()}
