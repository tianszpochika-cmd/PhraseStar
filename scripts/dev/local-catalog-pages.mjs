// L28-02. Only the fixed test gateway and a pre-existing synthetic learner.
// Read public and learner projections, never print payloads or cursors.
import assert from 'node:assert/strict'
import { localClient } from './local-learner.mjs'
import { localCatalog } from '../content/catalog-readback.mjs'
import { practiceUnits,workbookPracticeUnits } from '../content/local-practice-units.mjs'
import { workbooks } from '../content/practice-workbooks.mjs'
import { containers,checkDocker } from './windows/local.mjs'
import { publishedRows,catalog } from './local-workbook-fixtures.mjs'

assert.deepEqual(process.argv.slice(2),['--verify'])
const open='/public/content/catalog'
const own='/content/learner/catalog'
const publicClient=localClient()
const learner=localClient()
const listed=card=>card.contentCode.startsWith('lab.practice.')
const trials=[...practiceUnits(),...workbookPracticeUnits(workbooks())]
assert.equal(trials.length,271)
const byCode=new Map(trials.map(({contentCode,content})=>[contentCode,content]))
const fields=['contentCode','contentType','title','summary','contentLocale','targetLevel','contentVersionId','availability'].sort()
let stage='start'
try {
  checkDocker()
  const db=containers(['mysql']).mysql
  assert(db?.healthy)
  const live=publishedRows(db.id)
  const summary=catalog(live,trials).summary
  const versions=new Map(live.map(([key,value])=>[key,Number(value)]))
  assert.equal(summary.lessons,271)
  assert.equal(summary.primaries,1449)
  assert.equal(summary.questions,4347)
  stage='open'
  const defaultPage=await publicClient.readPage(open)
  assert.equal(defaultPage.meta.pageSize,20)
  assert.equal(defaultPage.data.length,20)
  assert.equal(defaultPage.meta.hasMore,true)
  const next=encodeURIComponent(defaultPage.meta.nextCursor)
  const again=await publicClient.readPage(open)
  assert.deepEqual(again.data,defaultPage.data)
  assert.equal(again.meta.nextCursor,defaultPage.meta.nextCursor)
  const pageTwo=await publicClient.readPage(open+'?cursor='+next)
  assert.equal(pageTwo.data.length,20)
  assert.equal(new Set([...pageTwo.data,...defaultPage.data].map(x=>x.contentCode)).size,40)
  stage='errors'
  for (const suffix of ['pageSize=0','pageSize=101','cursor=invalid']) {
    await publicClient.call('GET',open+'?'+suffix,undefined,[400])
  }
  await publicClient.call('GET',open+'?targetLevel=A1&cursor='+next,undefined,[409])
  await publicClient.call('GET',own,undefined,[401])
  stage='catalog'
  const main=await localCatalog(publicClient,open+'?pageSize=100')
  const cards=main.items.filter(listed)
  assert.equal(cards.length,271)
  assert.equal(main.pages,Math.ceil(main.items.length/100))
  for (const card of cards) {
    assert.deepEqual(Object.keys(card).sort(),fields)
    const expected=byCode.get(card.contentCode)
    assert(expected && card.title===expected.title && card.targetLevel===expected.targetLevel)
    assert.equal(card.contentVersionId,versions.get(card.contentCode))
    assert.equal(card.availability,'PUBLISHED')
  }
  stage='filter'
  const filtered=await localCatalog(publicClient,open+'?targetLevel=C2&contentLocale=en-US&pageSize=7')
  assert.equal(filtered.items.filter(listed).length,25)
  assert(filtered.items.every(c=>c.targetLevel==='C2'&&c.contentLocale==='en-US'))
  stage='site'
  const site=await publicClient.call('GET','/public/site/projection')
  assert.equal(site.courses.length,100)
  assert(site.courses.every(row=>main.items.some(c=>c.contentCode===row.contentCode&&c.contentVersionId===row.contentVersionId)))
  stage='learner'
  await learner.start('course-feedback')
  await learner.call('GET',own+'?cursor='+next,undefined,[409])
  const personal=await localCatalog(learner,own+'?pageSize=100')
  assert.deepEqual(personal.items.filter(listed),cards)
  const last=cards.at(-1)
  const detail=await learner.call('GET','/content/learner/'+encodeURIComponent(last.contentCode))
  assert.equal(detail.content.contentVersionId,last.contentVersionId)
  assert.equal(detail.learnerAccess.available,true)
  assert.doesNotMatch(JSON.stringify([main.items,personal.items,detail]),/"(?:answerRule|correctOption|answerOptionId|gradableQuestions|readingRuleSeal|ruleDigest)"/)
  console.log(JSON.stringify({result:'PASS',summary,pages:[main.pages,personal.pages],cards:cards.length,
    c2:filtered.items.filter(listed).length,c2Pages:filtered.pages,site:site.courses.length,defaultPage:20,
    bounds:[400,400,400],scopeConflict:[409,409],anonymous:401,learnerLastDetail:true}))
} catch(error){
  console.error(JSON.stringify({result:'FAIL',stage,name:error.name,
    line:error.stack?.split('\n').find(s=>s.includes('local-catalog-pages.mjs:')),
    http:[publicClient.calls.at(-1)?.status,learner.calls.at(-1)?.status]}))
  process.exitCode=1
} finally {await learner.finish()}
