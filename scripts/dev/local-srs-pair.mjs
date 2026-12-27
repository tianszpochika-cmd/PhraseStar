// L54. First synthetic learner stays on wall time. The second may advance 0…89 days.
import assert from 'node:assert/strict'
import { lstatSync,readFileSync,readdirSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { run,safeDirectory } from './windows/local.mjs'
import { runDirectory,readRun,digest } from './local-curriculum-fixtures.mjs'

const [mode,arg,...extra]=process.argv.slice(2)
assert(!extra.length && (mode==='--prepare' ? !arg : mode==='--bind-new' && /^[a-f0-9]{12}$/.test(arg)))
const id=arg??JSON.parse(run(process.execPath,['scripts/dev/local-curriculum-fixtures.mjs','--prepare-repair'],
  {timeout:180000})).run
if(!arg) run(process.execPath,['scripts/dev/local-review-topics.mjs',id],{timeout:120000})
const folder=runDirectory(id)
safeDirectory(folder)
assert.deepEqual(readdirSync(folder).sort(),['day.txt','owners.txt','repair-only.txt','transport.txt'])
const pair=readRun(id)
assert.deepEqual(pair.map(p=>p.dailyQuotaMinutes),[5,15])
const read=name=>{
  const path=join(folder,name)
  const f=lstatSync(path)
  assert(f.isFile() && !f.isSymbolicLink() && f.nlink===1 && f.size<=180)
  return readFileSync(path,'utf8').trim()
}
assert.equal(read('day.txt'),'0')
assert.equal(read('repair-only.txt'),'D0,D1,D7')
const nonce=read('transport.txt')
assert.match(nonce,/^[a-f0-9]{16}$/)
const digestText=digest(['srs-control-v1',nonce,...pair.map(p=>p.owner)].join('|'))
writeFileSync(join(folder,'srs-real-control.txt'),digestText+'\n',{flag:'wx',mode:0o600})
console.log(JSON.stringify({result:'PASS',id,controlMinutes:5,simulatedMinutes:15,topics:2}))
