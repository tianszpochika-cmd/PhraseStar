// R1-070/071. Exercise the real login and immutable draft UI without activating a different edition.
import { chromium } from 'playwright';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { localCertificate, gatewayOrigin } from './local-iam.mjs';
import { loginUrl, localBrowserContext } from './local-browser-policy.mjs';
import { syntheticEdition } from './local-placement-editions.mjs';
import { localPlacementPool } from '../content/local-placement-pool.mjs';

const readPool=process.argv.length===3&&process.argv[2]==='--pool-readonly';
assert(process.argv.length===2||readPool);
const origin = 'http://127.0.0.1:18181';
const endpoint = gatewayOrigin + '/api/v1/admin/content-commands/placement/editions';
const pin = createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({type:'spki',format:'der'})).digest('base64');
const browser = await chromium.launch({channel:process.env.PHRASESTAR_BROWSER ?? 'msedge',headless:true,
  args:['--ignore-certificate-errors-spki-list=' + pin]});
const errors = [];
const rejected = [];
const statuses = [];
let stage = 'login';
const folder = '.runtime/local-browser/placement';
mkdirSync(folder,{recursive:true});
try {
  const context = await localBrowserContext(browser,origin,{viewport:{width:1440,height:960},locale:'zh-CN'},
    ()=>rejected.push('denied'));
  await context.route(endpoint, route => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    if(readPool){rejected.push('unexpected-write');return route.abort()}
    const body = r.postDataJSON();
    if (body?.action === 'SAVE' && body.source === 'LOCAL_SYNTHETIC' && body.title === '【本地合成】浏览器保存复验')
      return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',()=>errors.push('pageerror'));
  page.on('console',m=>{if(m.type()==='error')errors.push('console')});
  page.on('response',r=>{if(r.url().startsWith(endpoint))statuses.push(r.status())});
  const actor = JSON.parse(readFileSync('.runtime/local-accounts/editor.json','utf8'));
  assert.ok(/^lab-editor-[a-f0-9]+@local[.]invalid$/.test(actor.identifier));
  await page.goto(origin+'/login');
  assert.equal(new URL(page.url()).origin,origin);
  await page.locator('input[name=identifier]:visible').first().fill(actor.identifier);
  await page.locator('input[name=password]:visible').first().fill(actor.password);
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click()]);
  assert.ok(login.ok());
  await page.waitForURL(url=>!url.pathname.includes('login'));
  stage='workspace';
  await page.goto(origin+'/items');
  const dialog = page.locator('[data-placement-bank]');
  const open = async () => {
    await page.locator('[data-placement-open]').click();
    await dialog.locator('input').first().waitFor({state:'attached'});
    await dialog.locator('.el-form').first().waitFor();
  };
  await open();
  if(readPool) {
    const {editions}=localPlacementPool()
    const tested=[]
    const stem=dialog.locator('textarea').first()
    const title=dialog.locator('.el-form input').first()
    for(const edition of editions) {
      stage='read-edition-'+(tested.length+1)
      if(await title.inputValue()!==edition.title) {
        await dialog.locator('.versions').click()
        const choice=page.locator('.el-select-dropdown__item:visible').filter({hasText:edition.title})
        const [reply]=await Promise.all([
          page.waitForResponse(r=>r.url().startsWith(endpoint+'?')&&r.request().method()==='GET'),
          choice.click()
        ])
        assert.equal(reply.status(),200)
      }
      await page.waitForFunction(text=>document.querySelector('[data-placement-bank] .el-form input')?.value===text,edition.title)
      assert.equal(await stem.inputValue(),edition.items[0].stem)
      const count=edition.items.length
      await dialog.locator('.el-form').first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item:visible').filter({hasText:count+' / '+count+' · '}).click()
      assert.equal(await stem.inputValue(),edition.items.at(-1).stem)
      const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'导出 JSON'}).click()])
      assert.deepEqual(JSON.parse(readFileSync(await download.path(),'utf8')).items,edition.items)
      await download.delete()
      tested.push(count)
    }
    stage='read-pool-layout'
    for(const width of [1440,768,390]){
      await page.setViewportSize({width,height:960})
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    }
    assert.deepEqual(errors,[])
    assert.deepEqual(rejected,[])
    assert.deepEqual(tested,[77,77,77,76])
    console.log(JSON.stringify({result:'PASS',mode:'POOL_READ_ONLY',tested,statuses,widths:[1440,768,390]}))
  } else {
  stage='edit';
  const edition=syntheticEdition();
  await dialog.locator('input[type=file]').setInputFiles({name:'local.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(edition))});
  const name = dialog.locator('.el-form input').first();
  await name.fill('【本地合成】浏览器保存复验');
  const stem = dialog.locator('textarea').first();
  assert.equal(await stem.inputValue(),edition.items[0].stem);
  stage='discard protection';
  await dialog.getByRole('button',{name:'新建题集'}).click();
  await page.locator('.el-message-box').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await name.inputValue(),'【本地合成】浏览器保存复验');
  stage='save';
  const [reply]=await Promise.all([page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='POST'),
    page.getByRole('button',{name:'另存草稿'}).click()]);
  assert.ok(reply.ok());
  const receipt=(await reply.json()).data;
  assert.equal(receipt.status,'DRAFT');
  assert.notEqual(receipt.activeVersion,receipt.version);
  await dialog.locator('.el-alert--success').waitFor();
  stage='readback';
  await page.reload();
  await open();
  assert.equal(await name.inputValue(),'【本地合成】浏览器保存复验');
  assert.equal(await stem.inputValue(),edition.items[0].stem);
  const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'导出 JSON'}).click()]);
  assert.deepEqual(JSON.parse(readFileSync(await download.path(),'utf8')).items,edition.items);
  await download.delete();
  stage='layout';
  for (const width of [1440,768,390]) {
    await page.setViewportSize({width,height:960});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const gap = await dialog.evaluate(el=>el.scrollWidth-el.clientWidth);
    assert.ok(gap<=1,'horizontal overflow '+gap);
    await page.locator('.el-dialog:visible').last().screenshot({path:folder+'/'+width+'.png'});
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(rejected,[]);
  console.log(JSON.stringify({result:'PASS',items:edition.items.length,version:receipt.version,
    active:receipt.activeVersion,statuses,widths:[1440,768,390],errors}));
  }
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',stage,statuses,errors,blocked:rejected.length,
    line:error.stack?.split('\n').find(s=>s.includes('local-placement-browser.mjs:')),
    error:error.name,overflow:error.message?.match(/horizontal overflow [0-9]+/)?.[0]}));
  process.exitCode=1;
} finally { await browser.close(); }
