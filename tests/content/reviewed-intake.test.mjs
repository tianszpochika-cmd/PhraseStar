import test from 'node:test'
import assert from 'node:assert/strict'
import {remainingBatches,plan} from '../../scripts/content/reviewed-intake.mjs'

test('L24-02 resume after lost receipt retains reviewed order and type-qualified keys',()=>{
  const rows=Array.from({length:150},(_,i)=>({lexeme:{headword:String(i)}}))
  const batches=[{items:rows.slice(0,100)},{items:rows.slice(100)}]
  const seen=new Set(rows.slice(0,100).map(r=>'word|'+r.lexeme.headword))
  seen.add('item|101')
  const pending=remainingBatches(batches,seen)
  assert.deepEqual(pending.map(b=>b.length),[40,10])
  assert.deepEqual(pending.flat(),rows.slice(100))
  assert.deepEqual(batches.flatMap(b=>b.items),rows)
  assert.deepEqual(remainingBatches(batches,new Set(rows.map(r=>'word|'+r.lexeme.headword))),[])
})

test('L24-02 unknown sources cannot address existing packs',()=>{
  assert.throws(()=>plan('usage','a2'))
  assert.throws(()=>plan('usage','../a1'))
  assert.throws(()=>plan('archive','a1'))
})
