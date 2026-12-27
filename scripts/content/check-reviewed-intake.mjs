// L23 read-only audit. Reproduce every previously pinned inbox and compare
// B9 rows including examples, answer choices, links and reading evidence.
import assert from 'node:assert/strict'
import {readdirSync,readFileSync,lstatSync} from 'node:fs'
import {join} from 'node:path'
import {root,safeDirectory} from '../dev/windows/local.mjs'
import {inspectEditorialPack,editorialCounts} from './check-local-drafts.mjs'
import {plan} from './reviewed-intake.mjs'

if(process.argv.length===3 && process.argv[2]==='--counts') {
  console.log(JSON.stringify({scope:'PRIVATE_EDITORIAL_COUNTS',rows:editorialCounts()}))
  process.exit(0)
}
assert.equal(process.argv.length,2)
const dir=join(root,'.runtime','editorial-preflight')
safeDirectory(dir)
const counts={packs:0,lexemes:0,examples:0,items:0,readings:0,rows:0}
const termsByKind={}
const heads=new Set()
const seen=new Set()
const retry=[]
for(const file of readdirSync(dir).filter(f=>/^[a-f0-9]{64}[.]json$/.test(f)).sort()) {
  const path=join(dir,file)
  const info=lstatSync(path)
  assert(info.isFile()&&info.size<=32768&&info.nlink===1)
  const proof=JSON.parse(readFileSync(path,'utf8'))
  try {
    const pack=plan(proof.kind,proof.name)
    assert(pack.signature+'.json'===file)
    assert.deepEqual(pack.proof,proof)
    assert(!seen.has(proof.contentCode))
    seen.add(proof.contentCode)
    const outcome=inspectEditorialPack(proof.contentCode,pack)
    assert.equal(outcome.result,'PASS')
    const {lexemes,items,readings}=outcome.expected
    assert(outcome.checked===lexemes+items+readings)
    counts.rows+=outcome.checked
    counts.packs++
    counts.lexemes+=lexemes
    counts.items+=items
    counts.readings+=readings
    for(const {items:batch} of pack.batches) for(const row of batch) if(row.lexeme) {
      counts.examples+=row.lexeme.senses.reduce((n,sense)=>n+sense.examples.length,0)
      termsByKind[proof.kind]=(termsByKind[proof.kind]??0)+1
      heads.add(row.lexeme.headword.normalize('NFKC').trim().toLowerCase())
    }
  } catch(error) {retry.push({file,reason:error.name})}
}
assert(counts.packs||retry.length)
console.log(JSON.stringify({result:retry.length?'FAIL':'PASS',scope:'LOCAL_B9_PRIVATE_DRAFTS',counts,
  termsByKind,distinctHeadsInThesePacks:heads.size,retry}))
if(retry.length)process.exitCode=1
