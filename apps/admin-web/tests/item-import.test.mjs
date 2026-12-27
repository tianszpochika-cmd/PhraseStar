import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/platform/item-import.ts',import.meta.url), 'utf8')
const js = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText
const { parseItemBatch, canApplyItems } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
const parse = text => parseItemBatch(text,'VOCAB-PHASE1',(key,p) => key + '-' + (p?.row ?? 0))
const q = {kind:'QUESTION', stem:'We say "hello", then leave.', fields:{options:['go','goes'],answerIndex:0}}
const csv = s => '"' + s.replaceAll('"','""') + '"'

test('CSV handles Excel BOM, comma, escaped quotation, CRLF and provenance', () => {
  const text = '\ufeffkind,stem,fields,sourceCode,licenseCode\r\nQUESTION,'+csv(q.stem)+' ,'+csv(JSON.stringify(q.fields))+',SRC,PENDING\r\n'
  assert.throws(() => parse(text),/itemImport.csv-2/)
  const rows = parse(text.replace('" ,','",'))
  assert.deepEqual(rows,[{contentCode:'VOCAB-PHASE1',item:{...q,sourceCode:'SRC',licenseCode:'PENDING'}}])
  assert.equal(parse('kind,stem,fields\r\nEXAMPLE,"One\r\ntwo",{}')[0].item.stem,'One\r\ntwo')
})
test('JSON arrays, nested item drafts and JSONL map to the same owner command', () => {
  const a = parse(JSON.stringify([q]))
  assert.deepEqual(a,parse(JSON.stringify(q)))
  assert.deepEqual(a,parse(JSON.stringify(a)))
  assert.equal(parse(Array.from({length:100},(_,i)=>JSON.stringify({...q,stem:'sample '+i})).join('\n')).length,100)
})
test('batch rejects ambiguous input, invalid pack, duplicates and oversized files', () => {
  for (const value of ['[]','', 'kind,fields,stem\nQUESTION,{},bad', 'kind,stem,fields\nQUESTION,"bad,{}',
    JSON.stringify([q,q]),JSON.stringify([{item:q,contentCode:'other'}]),JSON.stringify({...q, extra:'bad'}),
    JSON.stringify({...q,fields:null}),JSON.stringify({...q,kind:'UNSUPPORTED'}),JSON.stringify({...q,stem:'a'.repeat(2100000)}),
    JSON.stringify(Array.from({length:101},(_,i)=>({...q,stem:String(i)})))]) assert.throws(()=>parse(value))
})
test('preflight only applies to the exact submitted snapshot, partial errors never unlock apply', () => {
  const receipt = {ready:1,skipped:1,failed:0,invalid:0,total:2,dryRun:true}
  const ok = (r,current='submitted') => canApplyItems(r,'submitted',current)
  assert.equal(ok(receipt),true)
  assert.equal(ok(receipt,'edited during request'),false)
  for(const patch of [{failed:1},{invalid:1},{total:3},{ready:0},{dryRun:false}]) assert.equal(ok({...receipt,...patch}),false)
})
