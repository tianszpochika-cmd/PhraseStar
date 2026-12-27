// Keep the two inventories independent. A matching row is a status declaration,
// never proof that a feature works. Only docs/STATUS.md owns current progress.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const root=fileURLToPath(new URL('../../',import.meta.url))
const states=new Set(['NOT_STARTED','IN_PROGRESS','IMPLEMENTED','MOCK_VERIFIED','LOCAL_VERIFIED','INTEGRATED','ACCEPTED','EXTERNAL_BLOCKED','DECISION_REQUIRED'])
function pad(n){return String(n).padStart(2,'0')}

export function expand(raw,original) {
  const name=raw.replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').trim()
  let prefix=original?'L':undefined
  const keys=[]
  for (const span of name.split('、')){
    const m=original?/^L?(\d{2})(?:…(\d{2}))?$/.exec(span):/^(?:L(\d{2})-)?(\d{2})(?:…(\d{2}))?$/.exec(span)
    assert(m,'invalid task span '+span)
    if(!original&&m[1])prefix='L'+m[1]+'-'
    assert(prefix,'missing batch number')
    const first=Number(m[original?1:2])
    const last=Number(m[original?2:3]??first)
    assert(first>0 && last>=first,'inverted range '+span)
    for(let i=first;i<=last;i++)keys.push(prefix+pad(i))
  }
  return keys
}

export function auditInventory(plan,status) {
  const planned=new Map()
  const lines=plan.split(/\r?\n/)
  for(const [index,line] of lines.entries()) {
    const cells=line.split('|').map(c=>c.trim())
    const m=/^(L\d\d(?:-\d\d)?)(?:\s+(.*))?$/.exec(cells[1]??'')
    if(!line.startsWith('|')||!m)continue
    const [,key,title]=m
    assert(!planned.has(key),'duplicate plan '+key)
    const criteria=cells.at(-2)
    assert(criteria,'no criteria '+key)
    planned.set(key,{key,title:title??criteria,criteria,planLine:index+1})
  }
  const sections=status.split(/\r?\n/)
  const actual=new Map()
  let original,enabled=false
  for(const [index,line] of sections.entries()){
    if(line.startsWith('##')){
      original=line==='### 原始项目逐项复核'
      enabled=original||line==='### 后续本地开发'||line==='### 第 51 批起的本地开发'
      continue
    }
    if(!enabled||!/^\| \[?L\d\d/.test(line))continue
    const [,raw,state,scope]=line.split('|').map(s=>s.trim())
    assert(states.has(state) && scope,'invalid status line '+(index+1))
    for(const key of expand(raw,original)){
      assert(planned.has(key),'undefined task '+key)
      assert(!actual.has(key),'duplicate status '+key)
      actual.set(key,{...planned.get(key),state,scope,statusLine:index+1})
    }
  }
  const originalKeys=Array.from({length:48},(_,i)=>'L'+pad(i+1))
  assert.deepEqual([...planned.keys()].filter(k=>k.length===3).sort(),originalKeys)
  for(const key of planned.keys())assert(actual.has(key),'missing status '+key)
  const tasks=[...actual.values()].sort((a,b)=>a.key.localeCompare(b.key))
  function group(test){
    const selected=tasks.filter(row=>test(row.key))
    const counts={}
    for(const task of selected)counts[task.state]=(counts[task.state]??0)+1
    return {total:selected.length,counts,unfinished:selected.filter(r=>!['LOCAL_VERIFIED','INTEGRATED','ACCEPTED'].includes(r.state)).map(r=>r.key)}
  }
  const original48=group(key=>key.length===3)
  const through50=group(key=>key.length>3&&Number(key.slice(1,3))<=50)
  assert.equal(through50.total,124,'batches 10–50 inventory changed')
  const remaining=group(key=>key.length>3&&Number(key.slice(1,3))>50)
  return {scope:'INVENTORY_ONLY',original48,through50,remaining,tasks}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,...extra]=process.argv.slice(2)
  assert(!extra.length&&['--summary','--json'].includes(mode))
  const read=name=>readFileSync(join(root,name),'utf8')
  const result=auditInventory(read('docs/06-design/v2-980plus/redesign/local-development-plan.md'),read('docs/STATUS.md'))
  if(mode==='--summary')delete result.tasks
  console.log(JSON.stringify(result,null,2))
}
