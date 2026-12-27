import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCurriculum } from '../../scripts/content/local-curriculum.mjs';
import { coverage } from '../../scripts/content/lexical-coverage.mjs';
import { availableTargets,checkUsage,reviewedSnapshot,usageBlind,usageDrafts,usageSource,usageSupplement } from '../../scripts/content/usage-supplement.mjs';
import { neighbors } from '../../scripts/content/usage-neighbors.mjs';
import { supplementSnapshot } from '../../scripts/content/usage-supplement.mjs';
import { reviewedSupplement } from '../../scripts/content/check-usage-reviews.mjs';

test('L13 supplementary snapshots reject new words, incomplete work sheets and stale evidence',()=>{
  assert.throws(()=>reviewedSupplement('essentials-04'));
  assert.throws(()=>reviewedSupplement('../a1'));
  for(const queue of ['a1','a2-part1','a2-part2','b1']) {
    assert.throws(()=>supplementSnapshot(queue,[]));
    assert.throws(()=>supplementSnapshot(queue,[{revision:'stale',answers:'a'.repeat(100)}]));
    const {revision}=usageBlind(queue,1,queue.includes('part')?75:50);
    assert.throws(()=>supplementSnapshot(queue,[{revision,answers:'a'}]));
  }
});

test('L13 original 90 lessons remain unchanged while 450 terms get 900 independent bilingual examples',()=>{
  const original=buildCurriculum();
  const {rows}=usageSupplement();
  const words=new Map(original.lessons.flatMap(l=>l.words.map(w=>[w.headword,w])));
  assert.equal(rows.length,450);
  assert.equal(new Set(rows.flatMap(r=>r.lexeme.senses[0].examples.map(x=>x.en))).size,900);
  for(const {lexeme} of rows){
    const source=words.get(lexeme.headword);
    assert.equal(lexeme.headword,source.headword);
    assert.equal(lexeme.licenseCode,'PENDING-REVIEW');
    assert.equal(lexeme.collocations[0].text,source.phrase);
    assert.notEqual(lexeme.collocations[1].text,source.phrase);
    const sense=lexeme.senses[0];
    assert(sense.meaningCn && sense.meaningEn && sense.pos===source.pos);
    assert.equal(sense.examples.length,2);
    assert.equal(source.examples,undefined);
  }
  assert.deepEqual(buildCurriculum(),original);
  const {batches}=usageDrafts();
  assert.deepEqual(batches.map(b=>b.items.length),[100,100,100,100,50]);
  assert(batches.every(b=>b.dryRun));
});

test('L13 strict checks fail closed on wrong source, unsafe data, repeated translations and swapped templates',()=>{
  for(const edit of [
    x=>{delete x.a1.office;},
    x=>{x.a1.extra=x.a1.office;},
    x=>{x.a1.office[0]='https://example.invalid';},
    x=>{x.a1.office[2]='a small office';},
    x=>{x.a1.office[4][1][1]=x.a1.office[4][0][1];},
    x=>{x.a1.office[4][0][0]='It is nearby.';},
    x=>{x.a1.office[4][0][0]='My office is an office.';},
    x=>{x.a1.office[4][0][0]='I work in a small office above a shop.';},
    x=>{x.a1.gate[4][0][0]=x.a1.office[4][0][0].replace('office','gate');},
  ]){
    const data=usageSource();
    edit(data);assert.throws(()=>usageSupplement(data));
  }
  const data=usageSource();
  delete data.a1.office;
  assert.equal(usageSupplement(data,{partial:true}).rows.length,449);
});

test('L13 independent review sheets bind the revision, Chinese clue and source range',()=>{
  const {revision,tasks}=usageBlind('b1',51,50);
  assert.equal(tasks.length,100);
  assert(tasks.every(q=>q.stem.split('___').length===2 && q.stem.endsWith('）') && q.options.length===3));
  assert(tasks.every(q=>!q.options.includes('immediately') || !q.options.includes('quickly')));
  for(const task of tasks) assert.deepEqual(Object.keys(task).sort(),['index','options','stem']);
  assert.throws(()=>checkUsage('b1',51,50,revision,'b'.repeat(99)));
  assert.throws(()=>checkUsage('b1',1,50,revision,'a'.repeat(100)));
  assert.throws(()=>usageBlind('a2-part1',75,2));
  assert.throws(()=>usageBlind('../other',1,50));
  assert.equal(checkUsage('b1',51,50,revision,'a'.repeat(100)).allowsLearning,false);
});

test('L13 additional dictionary words retain true origin and do not double-count review tasks as graded exercises',()=>{
  const before=coverage({supplement:true});
  const after=coverage({dictionary:true});
  const {rows}=usageSupplement(undefined,{dictionary:true});
  assert.equal(before.total.examples,1104);
  assert.equal(after.total.headwords-before.total.headwords,rows.length-450);
  assert.equal(after.total.examples,after.total.headwords*2);
  assert.equal(before.total.practice,after.total.practice);
  assert.equal(before.total.grammarTopics,after.total.grammarTopics);
  assert.equal(after.bySource.dictionary.readings,0);
  assert.equal(usageDrafts({dictionary:true,queue:'essentials-04'}).batches[0].items.length,100);
  assert.throws(()=>usageDrafts({dictionary:true,queue:'not-registered'}));
  assert.equal(usageBlind('essentials-04',1,50).tasks.length,100);
  const selection=availableTargets(['office','son','office','clarify','mother']);
  assert.deepEqual(selection.available,[]);
  assert.equal(selection.alreadyPresent,after.total.headwords);
});

test('L13 review input is restricted to an independently checked new pack and never shares an original code',()=>{
  const queue='essentials-04';
  const {batches}=usageDrafts({dictionary:true,queue});
  assert(batches.flatMap(b=>b.items).every(item=>item.contentCode==='VOCAB-EN-LAB-ESSENTIALS-04'
    && item.lexeme.sourceCode==='LOCAL-EN-DICTIONARY-V1' && item.lexeme.licenseCode==='PENDING-REVIEW'));
  assert.throws(()=>reviewedSnapshot('a1',[]));
  assert.throws(()=>reviewedSnapshot('b1',[]));
  assert.throws(()=>reviewedSnapshot('../private',[]));
  assert.throws(()=>reviewedSnapshot(queue,[]));
  assert.throws(()=>reviewedSnapshot(queue,[{revision:'stale',answers:'a'.repeat(100)}]));
  assert.throws(()=>reviewedSnapshot(queue,[1,51].map(start=>({
    revision:usageBlind(queue,start,50).revision,answers:'b'.repeat(100),
  }))));
});

test('L13 near-duplicate advisory detects changes in only one detail',()=>{
  const row=(headword,en)=>({part:'example',lexeme:{headword,senses:[{examples:[{en}]}]}});
  const candidates=[row('yellow','The leaves turn yellow in autumn.'),row('red','The leaves turn red in autumn.'),
    row('blue','I picked a blue shirt for the party.')];
  assert.equal(neighbors(candidates).length,1);
  assert.equal(neighbors(candidates.slice(1)).length,0);
});
