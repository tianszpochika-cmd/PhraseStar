// L17-04. Check anonymous counts independently using the local synthetic operator.
// --closed-window uses only ops-lab and brackets the live 14-day panel with
// two independent SQL reads. No simulated future days enter its denominators.
import { chromium } from 'playwright';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkDocker, containers, root, run, secureLocalDirectory } from './windows/local.mjs';
import { gatewayOrigin, localCertificate } from './local-iam.mjs';
import { localBrowserContext, loginUrl } from './local-browser-policy.mjs';
import { localClient } from './local-learner.mjs';

const { host, services }=JSON.parse(readFileSync(join(root,'config/local-ports.json'),'utf8'));
const origin='http://'+host+':'+services['admin-web-dev'].port;
const api='/admin/ops/metrics?metricVersion=local.activity.v1';
const gateway=gatewayOrigin+'/api/v1'+api;
const folder=join(root,'.runtime/local-metrics');
let output;
const check=(ok,reason)=>{ if (!ok) throw new Error(reason); };
const day=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
const report={errors:0,blocked:0};
let stage='database';

function source() {
  checkDocker();
  const db=containers(['mysql']).mysql;
  check(db?.healthy,'local database');
  // Independently count DISTINCT accepted seconds. Only date and count columns leave MySQL.
  const sql=`
    WITH RECURSIVE secseq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM secseq WHERE n<15),
    practice AS (
      SELECT tenant_id,principal_id,practice_ref,DATE(created_at+INTERVAL 8 HOUR) opened,
             DATE(settled_at+INTERVAL 8 HOUR) done FROM learning_verified_practice
       WHERE tenant_id='platform' AND practice_kind='TODAY' AND session_id IS NOT NULL
         AND CAST(content_code AS BINARY) LIKE 'lab.practice.%'
         AND curriculum_item_code IS NOT NULL AND curriculum_dimension IS NOT NULL
    ), credited AS (
      SELECT DISTINCT p.principal_id, (s.accepted_ms DIV 1000)-secseq.n AS stamp
        FROM practice p JOIN learning_practice_signal s USING(tenant_id,principal_id,practice_ref)
        JOIN secseq ON secseq.n<=s.credited_seconds WHERE s.policy_version='P1_SESSION_V1'
    ), timed AS (
      SELECT principal_id,DATE(TIMESTAMPADD(SECOND,stamp+28800,'1970-01-01 00:00:00')) d, COUNT(*) seconds_seen
        FROM credited GROUP BY principal_id,d
    ), activity AS (
      SELECT principal_id,d FROM timed UNION SELECT principal_id,done FROM practice WHERE done IS NOT NULL
    ), dates AS (SELECT d FROM activity UNION SELECT opened FROM practice)
    SELECT dates.d,COUNT(DISTINCT a.principal_id),
       (SELECT COUNT(*) FROM practice p WHERE p.opened=dates.d),
       (SELECT COUNT(*) FROM practice p WHERE p.opened=dates.d AND p.done=dates.d),
       (SELECT COUNT(*) FROM timed t WHERE t.d=dates.d),
       (SELECT COALESCE(SUM(t.seconds_seen),0) FROM timed t WHERE t.d=dates.d),
       COUNT(DISTINCT n.principal_id),COUNT(DISTINCT w.principal_id)
      FROM dates LEFT JOIN activity a ON a.d=dates.d
      LEFT JOIN activity n ON n.principal_id=a.principal_id AND n.d=DATE_ADD(dates.d,INTERVAL 1 DAY)
      LEFT JOIN activity w ON w.principal_id=a.principal_id AND w.d=DATE_ADD(dates.d,INTERVAL 7 DAY)
     GROUP BY dates.d ORDER BY dates.d`;
  const rows=run('docker',['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B learning_service'],{input:sql});
  return rows.split('\n').filter(Boolean).map(row=>{
    const [date,...values]=row.trim().split('\t');
    const [active,opened,completed_opened,timed,seconds,returning_d1,returning_d7]=values.map(Number);
    check(/^\d{4}-\d\d-\d\d$/.test(date) && values.length===7,'anonymous aggregate');
    return {date,active,opened,completed_opened,timed,study_ms:seconds*1000,returning_d1,returning_d7};
  });
}

export function audit(rows,expected) {
  check(Array.isArray(rows),'missing metrics');
  const values=new Map();
  for (const row of rows) {
    check(Object.keys(row).sort().join(',')==='generatedAt,metricCode,metricVersion,periodEnd,periodStart,state,value'
      && row.metricVersion==='local.activity.v1' && row.state==='READY' && row.metricCode.startsWith('local.activity.')
      && Number.isSafeInteger(row.value) && row.value>=0,'unsafe fields');
    const key=day(Date.parse(row.periodStart))+'.'+row.metricCode.slice('local.activity.'.length);
    check(!values.has(key),'duplicate field');
    values.set(key,row.value);
  }
  const now=rows.length ? day(Date.parse(rows[0].generatedAt)) : day(Date.now());
  for (const row of expected) {
    const {date,...counts}=row;
    for (const [code,value] of Object.entries(counts)) {
      const offset=code==='returning_d1'?1:code==='returning_d7'?7:0;
      const absent=offset ? !row.active || day(Date.parse(date)+86400000*offset)>=now : code==='study_ms' && !row.timed;
      const key=date+'.'+code;
      check(absent ? !values.has(key) : values.get(key)===value,'counts');
      values.delete(key);
    }
  }
  check(!values.size,'unexpected day or field');
}

export function denominators(row,cutoff) {
  const closed=row.date<cutoff;
  const ratio=(numerator,denominator,eligible)=>eligible && denominator
    ? (100*numerator/denominator).toLocaleString('en-US',{maximumFractionDigits:1})+'%' : '—';
  check(row.completed_opened<=row.opened && row.timed<=row.active && row.study_ms>=row.timed*1000
    && row.study_ms<=row.timed*86400000 && row.study_ms%1000===0,'inconsistent aggregate');
  const returning=offset=>{
    const count=row['returning_d'+offset];
    check(count<=row.active,'inconsistent return count');
    const mature=day(Date.parse(row.date)+offset*86400000)<cutoff && row.active>0;
    return {observed:mature,returned:mature?count:null,denominator:row.active,
      rate:ratio(count,row.active,mature)};
  };
  return {date:row.date,status:closed?'closed':row.date===cutoff?'partial':'simulated',
    active:row.active,opened:row.opened,completedOnDay:row.completed_opened,
    completion:ratio(row.completed_opened,row.opened,closed),
    timed:row.timed,seconds:row.timed?row.study_ms/1000:null,d1:returning(1),d7:returning(7)};
}

// Synthetic multi-day browser runs can still be writing. Never compare a moving sample, or
// conceal a mismatch by retrying when the bracketed SQL counts were already stable.
export async function confirmed(read,select=rows=>rows,query=source) {
  for (let attempt=0;attempt<5;attempt++) {
    const before=select(query());
    const result=await read();
    const after=select(query());
    if (JSON.stringify(before)!==JSON.stringify(after)) continue;
    audit(result,before);
    return before;
  }
  throw new Error('sample in motion');
}

async function closedPanel(page,panel) {
  const wall=Date.now(),until=day(wall),from=day(wall-13*86400000);
  let attempts=0,capturedAt;
  const sample=await confirmed(async()=>{
    attempts++;
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url()===gateway && r.request().method()==='GET'),
      attempts===1?page.goto(origin+'/dashboard?localMetrics=1'):panel.locator('[data-metric-recent]').click(),
    ]);
    check(response.ok(),'recent gateway response');
    const rows=(await response.json()).data;
    check(Array.isArray(rows)&&rows.length>0,'empty current sample');
    capturedAt=rows[0].generatedAt;
    check(day(Date.parse(capturedAt))===until && day(Date.now())===until,'date rolled over');
    for (const item of rows) {
      const start=Date.parse(item.periodStart);
      check(item.generatedAt===capturedAt && start===Date.parse(day(start)+'T00:00:00+08:00')
        && Date.parse(item.periodEnd)-start===86400000,'report clock mismatch');
    }
    return rows;
  },rows=>rows.filter(r=>r.date>=from && r.date<=until));
  stage='closed dashboard content';
  const expected=sample.map(r=>denominators(r,until));
  check(expected.some(r=>r.status==='closed' && r.opened>0),'no closed denominator');
  const table=panel.locator('[data-study-day]');
  await table.last().waitFor();
  await page.waitForLoadState('networkidle');
  check(await table.count()===expected.length,'recent rows');
  for (const item of expected) {
    const row=panel.locator('[data-study-day="'+item.date+'"]');
    const cells=(await row.locator('td').allTextContents()).map(v=>v.trim());
    check(cells.length===9 && await row.getAttribute('data-period')===item.status,'closed label');
    check(cells[1]===String(item.active) && cells[2]===String(item.opened)
      && cells[3]===String(item.completedOnDay) && cells[4]===item.completion,'closed completion');
    check(cells[5]===String(item.timed) && (item.seconds===null?cells[6]==='—':
      [item.seconds+' 秒',item.seconds+' s'].includes(cells[6])),'closed time');
    check(cells[7]===item.d1.rate && cells[8]===item.d7.rate,'closed retention');
  }
  check(!report.errors && !report.blocked,'console');
  await panel.screenshot({path:join(output,'closed-window.png'),animations:'disabled'});
  Object.assign(report,{scope:'CLOSED_WINDOW',from,until,capturedAt,attempts,days:expected});
}

async function browserCheck(closed=false) {
  const profile=JSON.parse(readFileSync(join(root,'.runtime/local-accounts/ops-lab.json'),'utf8'));
  check(/^lab-ops-lab-[a-f0-9]+@local\.invalid$/.test(profile.identifier) && profile.password?.length>=20,'fixture');
  const pin=createHash('sha256').update(new X509Certificate(localCertificate()).publicKey
    .export({type:'spki',format:'der'})).digest('base64');
  const browser=await chromium.launch({channel:process.env.PHRASESTAR_BROWSER ?? 'msedge',headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin]});
  try {
    const context=await localBrowserContext(browser,origin,{viewport:{width:1440,height:900},reducedMotion:'reduce'},
      ()=>report.blocked++);
    const page=await context.newPage();
    page.on('pageerror',()=>report.errors++);
    page.on('console',msg=>{ if(msg.type()==='error') report.errors++; });
    page.setDefaultTimeout(25000);
    stage='sign-in';
    await page.goto(origin+'/login');
    const identifier=page.locator('input[name=identifier]:visible').first();
    await identifier.waitFor();
    check(new URL(page.url()).origin===origin,'login origin');
    await identifier.fill(profile.identifier);
    await page.locator('input[name=password]:visible').first().fill(profile.password);
    const [auth]=await Promise.all([page.waitForResponse(r=>r.url()===loginUrl&&r.request().method()==='POST'),
      page.locator('button[type=submit]').first().click()]);
    check(auth.ok(),'login');
    await page.waitForFunction(()=>!location.href.includes('/login'));
    await page.waitForLoadState('networkidle');
    stage='dashboard';
    if (closed) return await closedPanel(page,page.locator('[data-local-metrics]'));
    const [recent]=await Promise.all([page.waitForResponse(r=>r.url()===gateway && r.request().method()==='GET'),
      page.goto(origin+'/dashboard?localMetrics=1')]);
    check(recent.ok(),'recent');
    const panel=page.locator('[data-local-metrics]');
    await panel.waitFor();
    const cutoff=day(Date.now()), end=day(Date.now()+89*86400000);
    const sample=await confirmed(async()=>{
      const [extended]=await Promise.all([page.waitForResponse(r=>r.url().startsWith(gateway+'&from=')&&r.request().method()==='GET'),
        panel.locator('[data-metric-sample]').click()]);
      check(extended.ok(),'sample response');
      return (await extended.json()).data;
    }, rows=>rows.filter(x=>x.date>=cutoff && x.date<=end));
    const rows=panel.locator('[data-study-day]');
    await rows.last().waitFor();
    await page.waitForLoadState('networkidle');
    stage='dashboard content';
    check(await rows.count()===sample.length,'table length');
    for (const row of sample) {
      const element=panel.locator('[data-study-day="'+row.date+'"]');
      const cells=await element.locator('td').allTextContents();
      check(Number(cells[1])===row.active && Number(cells[2])===row.opened && Number(cells[3])===row.completed_opened,
        'rendered counts');
      check(cells[4]==='—' && cells[7]==='—' && cells[8]==='—','premature percentage');
      check(await element.getAttribute('data-period')===(row.date===cutoff?'partial':'simulated'),'period label');
    }
    report.rendered=sample.length;
    report.renderedOpened=sample.reduce((n,r)=>n+r.opened,0);
    report.viewports=[];
    for (const width of [1440,820]) {
      await page.setViewportSize({width,height:900});
      const excess=await panel.evaluate(el=>{
        const scroll=el.querySelector('table').parentElement;
        return Math.max(0,el.scrollWidth-el.clientWidth,scroll.scrollWidth-scroll.clientWidth);
      });
      check(excess<=1,'panel overflow');
      report.viewports.push({width,excess});
      await panel.screenshot({path:join(output,'metrics-'+width+'.png'),animations:'disabled'});
    }
    check(!report.errors && !report.blocked,'console');
  } finally { await browser.close(); }
}

async function original() {
  const expected=source();
  check(expected.length>0,'no marked sample');
  const operator=localClient(),learner=localClient();
  try {
    stage='authorization';
    await learner.start('game-qa');
    await learner.call('GET',api,undefined,[403]);
    report.learnerDenied=true;
    await operator.start('ops-lab');
    stage='live metrics';
    const url=api+'&from='+expected[0].date+'&to='+expected.at(-1).date;
    const sample=await confirmed(()=>operator.call('GET',url));
    report.days=sample.length;
    report.opened=sample.reduce((n,r)=>n+r.opened,0);
    report.completedOnDay=sample.reduce((n,r)=>n+r.completed_opened,0);
    report.studySeconds=sample.reduce((n,r)=>n+r.study_ms,0)/1000;
    stage='limits';
    await operator.call('GET',api+'&from=2001-01-01&to=2001-06-01',undefined,[422]);
    audit(await operator.call('GET',api+'&from=2001-01-01&to=2001-01-02'),[]);
    report.emptyAndLimit=true;
  } finally { await Promise.allSettled([operator.finish(),learner.finish()]); }
  await browserCheck();
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  check(!args.length || args.length===1 && args[0]==='--closed-window','invalid local audit arguments');
  mkdirSync(folder,{recursive:true,mode:0o700});
  secureLocalDirectory(folder);
  output=mkdtempSync(join(folder,'check-'));
  try {
    if (args.length) await browserCheck(true);
    else await original();
    report.passed=true;
  } catch (error) {
    report.error=error.name;
    if (/^[A-Za-z -]{1,64}$/.test(error.message)) report.reason=error.message;
    report.stage=stage;
    process.exitCode=1;
  } finally {
    writeFileSync(join(output,'summary.json'),JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
    console.log(JSON.stringify({ ...report, output }));
  }
}
