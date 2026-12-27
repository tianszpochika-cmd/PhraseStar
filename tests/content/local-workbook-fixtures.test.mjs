import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { practiceUnits, workbookPracticeUnits } from '../../scripts/content/local-practice-units.mjs';
import { sources, workbooks } from '../../scripts/content/practice-workbooks.mjs';
import { catalog, pinCatalog, workbookMode } from '../../scripts/dev/local-workbook-fixtures.mjs';

const original = practiceUnits();
const [b2,c2] = workbookPracticeUnits(workbooks(sources().filter(row=>
  row.number===1 && ['B2','C2'].includes(row.level))));
const drafts = [...original,b2,c2];
function record({contentCode,content},i) {
  return [contentCode,String(300000+i),1,1,content.authorizationEvidenceRef,'a'.repeat(64),content.targetLevel,
    content.items.map(t=>t.itemCode),content.items.map(t=>t.displayOrder),content.items.map(t=>t.definition),
    content.gradableQuestions.map(q=>q.itemId)];
}
const rows = [...original,b2].map(record);
const first = (lesson,i=0)=>({question:String(lesson.content.items[i].definition.questionIds[0]),
  skill:lesson.content.items[i].definition.skill});

test('L25 published subset pins the complete 90-unit outline plus only its approved supplement',()=>{
  const book = catalog(rows,drafts);
  assert.equal(book.summary.lessons,91);
  assert.equal(book.summary.workbooks,1);
  assert.equal(book.summary.primaries,630+b2.content.items.length);
  assert.equal(book.summary.questions,book.summary.primaries*3);
  assert.equal(book.seeds.size,book.summary.primaries);
  assert.equal(book.seeds.has(first(c2).question),false);
  assert.equal(book.seeds.has(first(b2).question),true);
  assert.equal(book.seeds.get(first(b2).question).question.stem,b2.content.gradableQuestions[0].stem);
  const changed = structuredClone(c2);
  changed.content.title+='!';
  assert.deepEqual(catalog(rows.toReversed(),[...original,b2,changed]).summary,book.summary);
  assert.throws(()=>catalog(rows.slice(0,-1),drafts),/no published workbooks/);
  assert.throws(()=>catalog(rows,original),/unknown or repeated/);
  assert.throws(()=>catalog([...rows,rows[0]],drafts),/unknown or repeated/);
});

test('L25 rejects a stale grant, edited skill, moved variant, or unrecognized target level',()=>{
  for (const change of [
    r=>{ r[4]='local-test-only:synthetic:'+'b'.repeat(64); },
    r=>{ r[6]='C1'; },
    r=>{ r[7][0]='lab.practice.missing.skill.1'; },
    r=>{ r[9][0].skill='VOCABULARY'; },
    r=>{ r[9][0].questionIds.reverse(); },
    r=>{ r[10].pop(); },
  ]) {
    const changed = structuredClone(rows);
    change(changed.at(-1));
    assert.throws(()=>catalog(changed,drafts),/authorization|seed mismatch/);
  }
  const edited = structuredClone(b2);
  edited.content.summary+='different';
  assert.notEqual(catalog(rows,[...original,edited]).summary.digest,catalog(rows,drafts).summary.digest);
});

test('L25 planned and settled questions must be primary seeds on their specific published version',()=>{
  const book = catalog(rows,drafts);
  const code = b2.contentCode, version = rows.at(-1)[1], id = first(b2).question;
  assert.equal(book.requireSeed(id,code,Number(version)).logical,code+'.skill.1');
  assert.throws(()=>book.requireSeed(id,code,'4'),/changed practice/);
  assert.throws(()=>book.requireSeed(id,c2.contentCode,version),/changed practice/);
  assert.throws(()=>book.requireSeed(String(+id+1),code,version),/changed practice/);
});

test('L25 same-level starts use available skills and otherwise follow the curriculum level ordering',()=>{
  const book = catalog(rows,drafts);
  const a = original.find(d=>d.content.targetLevel==='A1');
  const b = original.find(d=>d.content.targetLevel==='B1');
  assert.equal(book.requireStart('A1','foundation',first(a)),'A1');
  assert.throws(()=>book.requireStart('A1','workplace_daily',first(a)),/goal mismatch/);
  assert.equal(book.requireStart('B2','workplace_daily',first(b2,3)),'B2');
  assert.throws(()=>book.requireStart('B2','workplace_daily',first(b,6)),/baseline mismatch/);
  assert.equal(book.requireStart('B2','foundation',first(b2)),'B2'); // no B2 vocabulary
  assert.equal(book.requireStart('C1','workplace_daily',first(b2,3)),'B2');
  const upper = catalog([...rows,record(c2,999)],drafts);
  assert.equal(upper.requireStart('C1','workplace_daily',first(c2,3)),'C2');
});

test('L25 retries and checkpoint readback cannot change catalog, source hash, or the run mode',t=>{
  const dir = mkdtempSync(join(tmpdir(),'workbook-catalog-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const progress = [];
  let live = rows;
  const current = ()=>catalog(live,drafts);
  assert.equal(workbookMode(dir,false,[{day:1}],false),undefined);
  assert.throws(()=>pinCatalog(dir,[{day:1}],true,current),/before placement/);
  assert.throws(()=>pinCatalog(dir,[],false,current),/before placement/);
  const bound = pinCatalog(dir,progress,true,current);
  assert.throws(()=>workbookMode(dir,false,[],false),/flag required/);
  progress.push({day:1,workbookDigest:bound.summary.digest});
  bound.verify();
  assert.deepEqual(pinCatalog(dir,progress,false,current).summary,bound.summary);
  assert.throws(()=>pinCatalog(dir,[{day:1}],false,current),/different workbook history/);
  const path = join(dir,'workbooks-pin.json');
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),bound.summary);
  for (const [column,value] of [[1,'345678'],[2,2],[3,2],[5,'b'.repeat(64)]]) {
    live = structuredClone(rows);
    live.at(-1)[column]=value;
    assert.throws(()=>bound.verify(),/publication changed/);
    assert.throws(()=>pinCatalog(dir,progress,false,current),/publication changed/);
  }
  live = [...rows,record(c2,999)];
  assert.throws(()=>bound.verify(),/publication changed/);
  live = rows.slice(1);
  assert.throws(()=>bound.verify(),/publication changed/);
  live = rows;
  writeFileSync(path,JSON.stringify({...bound.summary,digest:'a'.repeat(64)}));
  assert.throws(()=>bound.verify(),/different workbook history/);
});
