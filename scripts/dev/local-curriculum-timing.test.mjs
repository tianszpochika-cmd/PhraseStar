import test from 'node:test';
import {strict as assert} from 'node:assert';
import {analyze, serviceEvents, summarizeHistogram} from './local-curriculum-timing.mjs';

const profile = (app,total)=>({app,total});
const days=Array.from({length:14},(_,n)=>({day:n+1,profiles:n%2?[profile('h5',1),profile('web',2)]
  : [profile('web',1),profile('h5',2)]}));
const metric=n=>({status:{200:n},measured:n,p50:8,p95:18,max:20});
const data={
  'web.attempt':metric(1),'web.settle':metric(1),
  'h5.attempt':metric(2),'h5.settle':metric(2),
  'h5.open':metric(3),'web.today':metric(4),
};
const file=(start,end,extra={})=>({name:'browser-'+(1000000000000+start)+'.json',record:{
  initialVerifiedDays:start,verifiedDays:end,targetDay:end,mode:'minutes',failed:false,
  counters:{errors:0,throttles:0},timeToFirstByteMs:data,...extra,
}});

test('weighted nearest-rank quantiles include repeated fast responses and sparse tails',()=>{
  assert.deepEqual(summarizeHistogram({'10':19,'900':1}),{measured:20,p50:10,p95:10,max:900});
  assert.deepEqual(summarizeHistogram({}),{measured:0,p50:null,p95:null,max:null});
  assert.throws(()=>summarizeHistogram({'1':-1}));
});

test('only single-day answer and settlement are uniquely attributable across dual-device checkpoints',()=>{
  const r=analyze([file(0,1),file(1,3)],days,[5,15],14);
  assert.deepEqual(r.exact.map(s=>s.quota),[5,15,5,15]);
  assert(r.exact.every(s=>s.fromDay===1 && s.method==='POST'));
  assert.equal(r.daysWithFullWriteCoverage,1);
  assert.deepEqual(r.missingBrowserDays,[4,5,6,7,8,9,10,11,12,13,14]);
  assert.throws(()=>analyze([file(0,1),file(0,1)],days,[5,15],14));
});

test('interrupted requests and restart readbacks never become successful timing samples',()=>{
  const result=analyze([file(0,0,{failed:true,targetDay:1,phase:'h5 open',diagnostics:[
    {app:'h5',kind:'response',status:503,latencyMs:5133,path:'/not-an-output-field'},
  ]}),file(0,1),file(1,1,{mode:'read-boundary',counters:{boundaryReadbacks:4}})],days,[5,15],14);
  assert.equal(result.interrupted[0].toDay,null);
  assert.equal(result.interrupted[0].events[0].status,503);
  assert(!JSON.stringify(result).includes('not-an-output-field'));
  assert.equal(result.interrupted[0].stats[0].p50,undefined);
  assert.equal(result.boundaries[0].readbacks,4);
  assert.equal(result.exact.length,4);
});

test('new histograms merge only successful samples from this run, keeping status counts separate',()=>{
  const sample={quota:15,app:'h5',family:'open'};
  const record=file(0,2,{quotaTimeToFirstByteMs:[
    {...sample,day:1,status:{200:1},successMs:{37:1}},
    {...sample,day:2,status:{200:2,401:1},successMs:{52:2}},
  ]});
  const result=analyze([record],days,[5,15],14);
  assert.equal(result.exact.length,1);
  assert.equal(result.exact[0].measured,3);
  assert.equal(result.exact[0].p50,52);
  record.record.quotaTimeToFirstByteMs[1].status={200:1,401:2};
  assert.throws(()=>analyze([record],days,[5,15],14));
});

test('service-log parser only extracts documented classifications, never raw lines or payloads',()=>{
  const prefix='2026-12-26T17:49:35.322+08:00  WARN internal VerifiedPracticeUpstreams   : Practice upstream operation=';
  const label='assessment.open method=POST status=0 outcome=response-timeout elapsedMs=5000';
  const entries=serviceEvents([prefix+label,prefix+label+' ignored',prefix+'https://example.invalid/secret','ignored'].join('\n'));
  assert.deepEqual(entries,[{at:'2026-12-26T17:49:35.322+08:00',operation:'assessment.open',method:'POST',
    status:0,outcome:'response-timeout',elapsedMs:5000}]);
});

