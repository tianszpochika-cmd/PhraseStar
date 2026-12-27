// L40. Compare only authorized, current public metadata with the independent
// teaching notes. No content owner API, enrollment token, lesson draft or assessment.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {catalogReadback} from '../content/catalog-readback.mjs'
import {gatewayOrigin} from './local-iam.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
const path=new URL('../../ai/experiments/local-qwen-v1/teaching-grammar-1.json',import.meta.url)
const grammar=JSON.parse(readFileSync(path,'utf8'))
assert.equal(grammar.source,'LOCAL_SYNTHETIC_GRAMMAR')
assert.equal(grammar.scope,'LOCAL_LAB_ONLY')
assert.equal(grammar.entries.length,90)
const counters={requests:0,throttles:0}
async function fetchPublic(suffix) {
  for(let attempt=0;attempt<2;attempt++) {
    await wait(1250)
    const result=await fetch(gatewayOrigin+'/api/v1/public/content/'+suffix,{
      signal:AbortSignal.timeout(16000),headers:{Accept:'application/json','Cache-Control':'no-cache'},redirect:'error'})
    counters.requests++
    if(result.status===429&&attempt===0){
      counters.throttles++
      await result.body.cancel()
      await wait(65000)
      continue
    }
    assert.equal(result.status,200)
    const body=await result.json()
    assert.doesNotMatch(JSON.stringify(body.data),/"(answerRule|correctOption|answerOptionId|gradableQuestions|readingRuleSeal|ruleDigest|explanations)"/)
    return body
  }
}
const all=await catalogReadback('catalog?pageSize=100',fetchPublic)
const cards=all.items.filter(c=>c.contentCode.startsWith('lab.practice.')&&!c.contentCode.startsWith('lab.practice.workbook.'))
assert.equal(cards.length,90)
const seen=new Set(),pins=[],levels={}
for(const card of cards){
  assert.match(card.contentCode,/^lab\.practice\.[a-z0-9.-]+$/)
  const {data}=await fetchPublic(card.contentCode)
  assert(data.contentType==='COURSE_UNIT'&&data.contentLocale==='en-US'&&data.availability==='PUBLISHED')
  assert(data.title.startsWith('【本地合成试学】')&&data.targetLevel===card.targetLevel)
  assert(data.contentCode===card.contentCode&&data.contentVersionId===card.contentVersionId)
  assert.equal(data.projectionKey,card.contentCode+':v'+card.contentVersionId)
  assert.match(data.cacheTag,/^[a-f0-9]{64}$/)
  const topics=data.items.filter(q=>q.itemType==='GRAMMAR')
  assert.equal(topics.length,1)
  const match=grammar.entries.filter(entry=>entry.levels.includes(data.targetLevel)&&entry.topics.includes(topics[0].displayText))
  assert.equal(match.length,1)
  assert(!seen.has(match[0].id))
  seen.add(match[0].id)
  pins.push([card.contentCode,card.contentVersionId,data.cacheTag,match[0].id,match[0].note])
  levels[data.targetLevel]=(levels[data.targetLevel]??0)+1
}
assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),grammar)
assert.equal(seen.size,90)
const digest=createHash('sha256').update(JSON.stringify([grammar.version,pins])).digest('hex')
console.log(JSON.stringify({result:'PASS',scope:'PUBLIC_METADATA_ONLY',topics:seen.size,levels,digest,...counters}))
