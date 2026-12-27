// Offline arithmetic only. Importing the audit must not log in, launch a browser or query a service.
import assert from 'node:assert/strict';
import test from 'node:test';
import { audit,confirmed,denominators } from './local-metrics-audit.mjs';

const cutoff='2026-12-27';
const sample={date:'2026-12-19',active:3,opened:6,completed_opened:4,timed:2,study_ms:7000,
  returning_d1:2,returning_d7:1};
const row=(code,value)=>({metricCode:'local.activity.'+code,metricVersion:'local.activity.v1',value,state:'READY',
  generatedAt:'2026-12-27T01:00:00Z',periodStart:'2026-12-18T16:00:00Z',periodEnd:'2026-12-19T16:00:00Z'});
const metrics=Object.entries(sample).slice(1).map(([key,value])=>row(key,value));

test('L17-04 completion uses opened, returns use baseline active, and duration is total verified seconds',()=>{
  const view=denominators(sample,cutoff);
  assert.equal(view.completion,'66.7%');
  assert.deepEqual(view.d1,{observed:true,returned:2,denominator:3,rate:'66.7%'});
  assert.deepEqual(view.d7,{observed:true,returned:1,denominator:3,rate:'33.3%'});
  assert.equal(view.seconds,7);
  audit(metrics,[sample]);
});

test('unfinished observation days, zero timing and true zero returns remain distinct',()=>{
  const atDaySeven=denominators({...sample,date:'2026-12-20',returning_d1:0},cutoff);
  assert.deepEqual(atDaySeven.d7,{observed:false,returned:null,denominator:3,rate:'—'});
  assert.equal(atDaySeven.d1.rate,'0%');
  const today=denominators({...sample,date:cutoff,timed:0,study_ms:0},cutoff);
  assert.equal(today.seconds,null);
  assert.equal(today.completion,'—');
  assert.equal(today.d1.rate,'—');
  assert.equal(denominators({...sample,opened:0,completed_opened:0},cutoff).completion,'—');
  assert.throws(()=>denominators({...sample,returning_d1:4},cutoff));
  assert.throws(()=>denominators({...sample,completed_opened:7},cutoff));
  assert.throws(()=>denominators({...sample,timed:0},cutoff));
});

test('no missing, repeated or identifying gateway fields can pass',()=>{
  assert.throws(()=>audit(metrics.slice(1),[sample]),/counts/);
  assert.throws(()=>audit([...metrics,metrics[0]],[sample]),/duplicate/);
  assert.throws(()=>audit([{...metrics[0],actor:'forbidden'},...metrics.slice(1)],[sample]),/unsafe/);
});

test('retry only a moving source, never a stable count discrepancy',async()=>{
  const wrong={...sample,opened:10};
  let reads=0;
  const brackets=[wrong,sample,sample,sample];
  assert.deepEqual(await confirmed(async()=>{reads++;return metrics;},undefined,()=>[brackets.shift()]),[sample]);
  assert.equal(reads,2);
  reads=0;
  await assert.rejects(confirmed(async()=>{reads++;return metrics;},undefined,()=>[wrong]),/counts/);
  assert.equal(reads,1);
  let calls=0;
  await assert.rejects(confirmed(async()=>metrics,undefined,()=>[calls++%2?wrong:sample]),/sample in motion/);
  assert.equal(calls,10);
});
