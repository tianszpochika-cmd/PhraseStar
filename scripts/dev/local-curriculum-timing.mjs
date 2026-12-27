// Offline-only browser response timing audit. No HTTP, credentials or database
// connection. Old browser exports contain per-process percentiles, not samples.
// Never average medians or pool a failed segment into a successful distribution.
import { strict as assert } from 'node:assert';
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDirectory } from './local-curriculum-fixtures.mjs';
import { root } from './windows/local.mjs';

const verbs = Object.freeze({today:'GET',plan:'GET',open:'POST',attempt:'POST',settle:'POST'});
const kinds = new Set(Object.keys(verbs));
const clients = new Set(['h5','web']);
const numeric = n => Number.isSafeInteger(n) && n>=0;
const count = a=>a.reduce((s,n)=>s+n,0);
const range = (first,last)=>Array.from({length:Math.max(0,last-first+1)},(_,i)=>i+first);
const responses = status => Object.entries(status).reduce((sum,[code,value])=>{
  assert(/^[1-5]\d{2}$/.test(code) && numeric(value));
  return sum+value;
},0);
const clean = status => Object.keys(status).every(code=>/^2\d\d$/.test(code));
const trustedLabel = text=>typeof text==='string' && /^[a-zA-Z0-9 _:.-]{1,64}$/.test(text) ? text : 'unknown';

export function summarizeHistogram(histogram) {
  const entries = Object.entries(histogram).map(([raw,n])=>{
    const ms = Number(raw);
    assert(numeric(ms) && String(ms)===raw && numeric(n));
    return [ms,n];
  }).filter(([,n])=>n>0).sort((a,b)=>a[0]-b[0]);
  const total = count(entries.map(([,n])=>n));
  function percentile(p) {
    let remaining = Math.ceil(p*total);
    for (const [ms,n] of entries) if ((remaining-=n)<=0) return ms;
    return null;
  }
  return {measured:total,p50:percentile(.5),p95:percentile(.95),max:percentile(1)};
}

function endpoints(record) {
  const list = [];
  for (const [label,stats] of Object.entries(record.timeToFirstByteMs)) {
    const [app,op] = label.split('.');
    if (!clients.has(app) || !kinds.has(op)) continue;
    const total=responses(stats.status);
    assert(numeric(stats.measured) && stats.measured<=total);
    const detail={app,op,method:verbs[op],responses:total,measured:stats.measured,status:stats.status};
    if (!record.failed && clean(stats.status) && stats.measured>0) {
      assert([stats.p50,stats.p95,stats.max].every(numeric) && stats.p50<=stats.p95 && stats.p95<=stats.max);
      Object.assign(detail,{p50:stats.p50,p95:stats.p95,max:stats.max});
    }
    list.push(detail);
  }
  return list;
}

function quotaStats(record,first,last,quotas) {
  const bins = new Map();
  for(const item of record.quotaTimeToFirstByteMs ?? []) {
    if (item.day<first || item.day>last) continue;
    assert(numeric(item.day) && quotas.includes(item.quota) && clients.has(item.app) && kinds.has(item.family));
    const success=Object.fromEntries(Object.entries(item.status).filter(([code])=>/^2\d\d$/.test(code)));
    assert(summarizeHistogram(item.successMs).measured<=responses(success));
    const key=[item.quota,item.app,item.family].join('.');
    if (!bins.has(key)) bins.set(key,{quota:item.quota,app:item.app,op:item.family,method:verbs[item.family],histogram:{}});
    const bin=bins.get(key).histogram;
    for(const [ms,n] of Object.entries(item.successMs)) bin[ms]=(bin[ms]??0)+n;
  }
  return [...bins.values()].map(({histogram,...tag})=>({...tag,...summarizeHistogram(histogram)}));
}

function interruption(record) {
  return {
    phase:trustedLabel(record.phase),day:record.verifiedDays+1,
    events:(record.diagnostics ?? []).filter(d=>d.status || d.kind==='request failed' || d.screen)
      .map(d=>({app:trustedLabel(d.app),kind:trustedLabel(d.kind),status:numeric(d.status)?d.status:null,
        latencyMs:numeric(d.latencyMs)?d.latencyMs:null,network:d.network && trustedLabel(d.network),
        at:typeof d.at==='string' && Number.isFinite(Date.parse(d.at))?new Date(d.at).toISOString():null,
        ...(d.rateLimitBackendUnavailable!==undefined?{rateLimitBackendUnavailable:d.rateLimitBackendUnavailable===true}:{}),
        ...(d.screen?{screen:trustedLabel(d.screen),quota:numeric(d.quota)?d.quota:null}:{})})),
  };
}

export function analyze(records,progress,quotas,through) {
  assert([14,30,60,90].includes(through) && progress.length>=through);
  assert([[5,15],[30,45]].some(pair=>pair.join()===quotas.join()));
  const days=progress.slice(0,through);
  assert(days.every((d,i)=>d.day===i+1 && d.profiles.length===2 && d.profiles[0].app!==d.profiles[1].app
    && d.profiles.every(p=>clients.has(p.app) && numeric(p.total) && p.total>0)));
  const completed = [],interrupted = [],boundaries = [],exact = [];
  const seen = new Set(),cleanDays=new Set(),coveredDays=new Set();
  for(const {name,record:r} of records) {
    assert(/^browser-\d{13}\.json$/.test(name));
    if (r.mode!=='minutes' && r.mode!=='read-boundary') continue;
    const {initialVerifiedDays:start,verifiedDays:end}=r;
    assert(numeric(start) && numeric(end) && end>=start);
    if (r.targetDay>through || end>through || start>through) continue;
    const stats=endpoints(r);
    const segment={name,fromDay:start+1,toDay:end,throttles:r.counters?.throttles ?? 0,
      challenges:r.counters?.challenges ?? 0,stats};
    if (r.mode==='read-boundary') {
      boundaries.push({name,day:end,failed:r.failed,readbacks:r.counters?.boundaryReadbacks??0,stats});
      continue;
    }
    if (r.failed) {
      interrupted.push({...segment,toDay:end>start?end:null,...interruption(r)});
      continue;
    }
    for(const d of range(start+1,end)) {
      assert(!seen.has(d),'duplicate successful day range');
      seen.add(d);
    }
    const grade = stats.filter(s=>s.op==='attempt');
    const settle = stats.filter(s=>s.op==='settle');
    const expected=count(days.slice(start,end).flatMap(d=>d.profiles.map(p=>p.total)));
    const complete = [grade,settle].every(items=>items.length>0 && items.every(s=>clean(s.status))
      && count(items.map(s=>s.measured))===expected);
    if (complete) for(const d of range(start+1,end)) cleanDays.add(d);
    completed.push({...segment,expectedTasks:expected,fullWriteCoverage:complete});
    // With both tabs open, Today/Plan/Open are mixed even on a single day.
    // Only attempt and settlement have exactly one designated tab per owner.
    if (r.quotaTimeToFirstByteMs?.length) {
      for(const s of quotaStats(r,start+1,end,quotas)) exact.push({name,fromDay:start+1,toDay:end,
        basis:'quota histogram',...s});
    } else if (end===start+1) {
      for(const s of [...grade,...settle]) {
        const i=days[start].profiles.findIndex(p=>p.app===s.app);
        if (i<0 || !clean(s.status) || s.measured!==days[start].profiles[i].total || s.measured===0) continue;
        exact.push({name,fromDay:end,toDay:end,basis:'single-day designated tab',quota:quotas[i],...s});
      }
    }
  }
  for (const s of [...completed,...interrupted]) {
    if (s.toDay!==null) for(const d of range(s.fromDay,s.toDay)) coveredDays.add(d);
  }
  const fullWriteCoverageByQuota = quotas.map((quota,i)=>({quota,
    total:count(days.map(d=>d.profiles[i].total)),
    tasksOnFullyMeasuredDays:count(days.filter(d=>cleanDays.has(d.day)).map(d=>d.profiles[i].total))}));
  return {
    quotas,through,
    definition:'Playwright responseStart in ms; excludes OPTIONS. Interrupted sessions, readbacks and successful sessions stay separate.',
    limits:'Older exports cannot be re-quantiled. Per-quota rows use only proven single-day writes or newer quota histograms.',
    operations:{today:'GET /learning/today',plan:'GET /learning/plans/current',
      open:'POST /learning/practice/{kind}/{id}/open',attempt:'POST /assessment/sessions/{id}/attempts',
      settle:'POST /learning/tasks/{id}/complete'},
    missingBrowserDays:range(1,through).filter(d=>!coveredDays.has(d)),
    daysWithFullWriteCoverage:cleanDays.size,fullWriteCoverageByQuota,exact,completed,interrupted,boundaries,
  };
}

function safeRead(path,limit=8*1024*1024) {
  const s=lstatSync(path);
  assert(s.isFile() && !s.isSymbolicLink() && s.nlink===1 && s.size<limit);
  return readFileSync(path,'utf8');
}

export function serviceEvents(log) {
  // These warnings lack a learner and request id. Never join them to a
  // browser by wall time. Keep only the explicit service-side classifications.
  const out=[];
  const labels=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+(?:Z|[+-]\d\d:\d\d)).*?VerifiedPracticeUpstreams\s+: Practice upstream operation=(content\.plan-items|content\.repair-variant|assessment\.(?:open|report|session|learning-source|reading-activities)|other) method=(GET|POST) status=(\d{1,3}) outcome=([a-z-]{1,28}) elapsedMs=(\d{1,9})\s*$/;
  for(const line of log.split('\n')) {
    const match=line.match(labels);
    if (!match) continue;
    const [,at,operation,method,status,outcome,elapsedMs]=match;
    out.push({at,operation,method,status:Number(status),outcome,elapsedMs:Number(elapsedMs)});
  }
  return out;
}

function run([id,until,...sessions]) {
  const directory=runDirectory(id);
  const meta=lstatSync(directory);
  assert(meta.isDirectory() && !meta.isSymbolicLink());
  assert.equal(safeRead(join(directory,'minutes.txt')).trim(),'P1_DAILY_PLAN_V1');
  const files = readdirSync(directory);
  const extended=files.includes('extended.txt');
  if (extended) assert.equal(safeRead(join(directory,'extended.txt')).trim(),'30,45');
  const records = files.filter(f=>/^browser-\d{13}\.json$/.test(f)).sort()
    .map(name=>({name,record:JSON.parse(safeRead(join(directory,name)))}));
  const progress=JSON.parse(safeRead(join(directory,'verified-days.json')));
  const result=analyze(records,progress,extended?[30,45]:[5,15],Number(until));
  result.serviceWarnings = sessions.map(id=>{
    assert(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id));
    const folder=join(root,'.runtime','windows-local',id);
    assert(!lstatSync(folder).isSymbolicLink());
    return {id,events:serviceEvents(safeRead(join(folder,'services.log'),128*1024*1024))};
  });
  const name='timing-'+until+'-'+Date.now()+'.json';
  writeFileSync(join(directory,name),JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify({name,quotas:result.quotas,through:result.through,fullCoverage:result.fullWriteCoverageByQuota,
    successfulRuns:result.completed.length,interruptedRuns:result.interrupted.length,
    boundaryRuns:result.boundaries.length,upstream:count(result.serviceWarnings.map(w=>w.events.length))}));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) run(process.argv.slice(2));

