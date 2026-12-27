// L13. Use the registered editor and actual local review dialog. No admin writes or file uploads.
import { chromium } from 'playwright';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync,mkdtempSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localCertificate } from '../dev/local-iam.mjs';
import { localBrowserContext,loginUrl } from '../dev/local-browser-policy.mjs';
import { root,secureLocalDirectory } from '../dev/windows/local.mjs';
import { pilotDrafts,pilotSource } from './lexical-pilot.mjs';

const args=process.argv.slice(2);
if(args.length && (args.length!==2 || args[0]!=='--queue' || !['pilot','frequent-02'].includes(args[1])))
  throw new Error('Expected [--queue pilot|frequent-02]');
const queue=args[1]??'pilot';
const second=queue==='frequent-02';
const preview=pilotDrafts(pilotSource(queue),{preview:true});
const file=join(root,'.runtime/local-accounts/editor.json');
const editor=JSON.parse(readFileSync(file,'utf8'));
const registry=JSON.parse(readFileSync(join(root,'config/local-ports.json'),'utf8'));
const origin='http://127.0.0.1:'+registry.services['admin-web-dev'].port;
const directory=join(root,'.runtime/local-review');
mkdirSync(directory,{recursive:true,mode:0o700});
secureLocalDirectory(directory);
const output=mkdtempSync(join(directory,'lexical-'));
const report={ queue, blocked:0, errors:0, chapters:0, units:0, passed:false };
const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
  .export({type:'spki',format:'der'})).digest('base64');
const browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER??'msedge',headless:true,
  args:['--ignore-certificate-errors-spki-list='+pin]});
const check=(ok,reason)=>{ if(!ok) throw new Error(reason); };
let stage='login';
try {
  const context=await localBrowserContext(browser,origin,{viewport:{width:1440,height:960},reducedMotion:'reduce'},
    ()=>report.blocked++);
  const page=await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror',()=>report.errors++);
  page.on('console',msg=>{if (msg.type()==='error') report.errors++;});
  await page.goto(origin+'/login');
  const user=page.locator('input[name=identifier]:visible').first();
  await user.waitFor();
  check(new URL(page.url()).origin===origin && /^lab-editor-[a-f0-9]+@local\.invalid$/.test(editor.identifier)
    && editor.password.length>=20,'fixture');
  await user.fill(editor.identifier);
  await page.locator('input[name=password]:visible').first().fill(editor.password);
  const [login]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl && r.request().method()==='POST'),
    page.locator('button[type=submit]').first().click()]);
  check(login.ok(),'sign in');
  await page.waitForFunction(()=>!location.href.includes('/login'));
  await page.waitForLoadState('networkidle');
  stage='open review';
  await page.goto(origin+'/content');
  await page.locator('[data-open-review]').click();
  const area=page.locator('[data-review-preview]');
  const source=JSON.stringify({curriculum:preview.curriculum});
  writeFileSync(join(output,queue+'-private.json'),source,{flag:'wx',mode:0o600});
  await area.locator('input[type=file]').setInputFiles({
    name:queue+'-private.json',mimeType:'application/json',buffer:Buffer.from(source),
  });
  stage='curriculum';
  await area.locator('[data-review-track]').waitFor();
  const chapter=area.locator('[data-review-chapter]');
  report.chapters=await chapter.locator('option').count();
  check(report.chapters===3,'chapter count');
  const question=area.locator('[data-review-question]');
  check(await question.locator('[data-review-variant]').count()===2,'variants');
  await question.locator('[data-review-variant]').first().click();
  const stem=await question.locator('h3').innerText();
  check(stem.includes('___') && /[\u4e00-\u9fff]/u.test(stem),'bilingual clue');
  await question.locator('[data-review-answer]').filter({hasText:second?/\beat\b/i:/\bshoe\b/i}).click();
  await question.locator('[data-review-evidence]').waitFor();
  check((await question.locator('[data-review-feedback]').innerText()).includes(
    second?'We eat breakfast before work.':'My shoe got wet'),'context');
  report.cloze=true;
  await area.screenshot({path:join(output,'context.png'),animations:'disabled'});
  stage='reading';
  await area.locator('[data-review-section=reading]').click();
  const titles=second?[
    ['Lunch in the Yard','The Blue Room','A Lunch Box for Two','The Radio in Our Kitchen'],
    ['One Concert, Two Arrivals','The Last Table at the Sale','Two Boxes at the Shop','Finding the Airport Bus'],
    ['The Key to the Tool Shed','A Bench with a View','Behind the Curtain','The Missing Stamp'],
  ]:[['The Other Shoe'],['A Basket for Sunday'],['The Queue at the Scanner','A Quiet Hour for Repairs']];
  for (const [index,units] of titles.entries()) {
    await chapter.selectOption({index});
    for (const [position,title] of units.entries()) {
      await area.locator('[data-review-unit]').selectOption({index:position});
      await area.getByText(title,{exact:true}).first().waitFor();
      check(await area.locator('[data-review-index] option').count()===6,'reading set');
      report.units++;
    }
  }
  await area.locator('[data-review-answer]').filter({hasText:second?'Memories for a book':'Above a shop'}).click();
  await area.locator('[data-review-evidence]').filter({hasText:second?'anniversary book':'busy shop'}).waitFor();
  report.evidence=true;
  await area.screenshot({path:join(output,'reading.png'),animations:'disabled'});
  stage='placement';
  await area.locator('[data-review-section=placement]').click();
  await area.locator('[data-review-paper]').selectOption({index:0});
  await question.locator('[data-review-answer]').filter({hasText:second?'neck':'Drink it'}).click();
  check(await question.locator('[data-review-feedback]').count()===0,'answer too early');
  await area.locator('[data-review-index]').selectOption({index:second?5:3});
  check(await question.locator('[data-review-answer]').count()===0,'unmeasured audio');
  report.placement=true;
  check(!report.errors && !report.blocked,'console');
  report.passed=true;
} catch(error) {
  report.stage=stage;
  report.error=error.name;
  if (/^[a-z ]{1,60}$/.test(error.message)) report.reason=error.message;
  process.exitCode=1;
} finally {
  await browser.close();
  writeFileSync(join(output,'summary.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({...report,output}));
}
