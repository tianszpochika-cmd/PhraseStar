import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
import { buildCurriculum } from '../../../scripts/content/local-curriculum.mjs'
import { validateCurriculum } from '../../../scripts/content/local-curriculum-check.mjs'

const { parseReview, reviewCopy, editReviewCopy } = await import('../src/domain/local-curriculum.ts')
const { itemExport, ItemExportError } = await import('../src/domain/local-course-export.ts')
const { parseItemBatch } = await import('../src/platform/item-import.ts')
const source = buildCurriculum()
const raw = JSON.stringify({curriculum:source, drafts:{command:'CREATE_DRAFT',token:'sensitive-test-only'}})
const copy = reviewCopy(raw)
const track = copy.book.tracks[0], chapter = track.chapters[0]
const [first,second] = chapter.units
const edit = {track:track.goal,chapter:chapter.id,id:second.id,position:1,
  title:'Local workshop',goal:'Ask about the train.',prerequisites:[]}

test('edits are reversible, remove commands and round-trip through the independent original validator', () => {
  assert.deepEqual(JSON.parse(copy.serialized),{curriculum:source})
  const updated = editReviewCopy(copy.serialized,edit)
  const saved = validateCurriculum(JSON.parse(updated.serialized).curriculum)
  assert.equal(saved.tracks[0].lessonIds[0],second.id)
  assert.equal(saved.tracks[0].chapters[0].lessons[0].id,second.id)
  assert.equal(saved.tracks[1].lessonIds[0],first.id)
  assert.equal(saved.lessons[1].goal,edit.goal)
  assert.equal(saved.lessons[1].steps[0].text,edit.goal)
  assert.deepEqual(saved.provenance,source.provenance)
  assert.deepEqual(saved.placement,source.placement)
  assert.equal(parseReview(updated.serialized).tracks[0].chapters[0].units[0].title,edit.title)
  assert.deepEqual(JSON.parse(copy.serialized),{curriculum:source})
  assert.equal(parseReview(copy.serialized).tracks[0].chapters[0].units[0].id,first.id)
})

test('missing, circular, duplicate and forward dependencies are rejected before any edit is committed', () => {
  for (const changes of [
    {prerequisites:[first.id]}, {prerequisites:[second.id]}, {prerequisites:['missing']},
    {position:2,prerequisites:[first.id,first.id]}, {position:0}, {position:99},
    {position:3}, {title:' '}, {goal:'<b>unsafe</b>'}, {goal:'https://example.invalid'},
  ]) assert.throws(() => editReviewCopy(copy.serialized,{...edit,...changes}))
  const updated = editReviewCopy(copy.serialized,edit)
  assert.throws(() => editReviewCopy(updated.serialized,{...edit,track:copy.book.tracks[1].goal,
    chapter:copy.book.tracks[1].chapters[0].id,position:2,prerequisites:[first.id]}))
  assert.deepEqual(JSON.parse(copy.serialized),{curriculum:source})
})

test('a forged approval, missing chapter or stale reference cannot become a re-exportable copy', () => {
  for (const mutate of [
    c => { c.provenance.reviewer = 'not-approved' },
    c => { c.provenance.authorizationEvidenceRef = 'test-only' },
    c => { c.tracks[0].chapters[0].lessons.pop(); c.tracks[0].lessonIds.pop() },
    c => { c.tracks[0].levels = ['B1'] },
    c => { c.lessons[1].prerequisites = [c.lessons[2].id] },
  ]) {
    const candidate = structuredClone(source)
    mutate(candidate)
    assert.throws(() => reviewCopy(JSON.stringify({curriculum:candidate})))
  }
})

const pack = 'VOCAB-PHASE1'
const row = {kind:'QUESTION',stem:'Office <shop> & "desk" 课文',fields:{options:['a','b'],answerIndex:0},
  sourceCode:'LOCAL-EN-EDITORIAL-V1',licenseCode:'PENDING-REVIEW',packCode:pack,
  itemId:'internal-id',createdBy:'private-test-staff',reviewTrail:{reviewer:'private-test-staff'},availability:'APPROVED'}
const exportText = rows => new TextDecoder().decode(itemExport(rows,pack,'json'))
test('JSON exports only re-importable authoring fields, never a staff identity or command state', () => {
  const raw = exportText([row])
  assert.doesNotMatch(raw,/internal-id|private-test-staff|APPROVED|reviewTrail|itemId/)
  const [result] = parseItemBatch(raw,pack,key => key)
  const {kind,stem,fields,sourceCode,licenseCode} = row
  assert.deepEqual(result,{contentCode:pack,item:{kind,stem,fields,sourceCode,licenseCode}})
  const xlsx = itemExport([row],pack,'xlsx')
  assert.deepEqual([...xlsx.slice(0,4)],[80,75,3,4])
  assert.doesNotMatch(new TextDecoder().decode(xlsx),/internal-id|private-test-staff|APPROVED|<f>|hyperlink/)
  assert.equal(parseItemBatch(exportText(Array.from({length:100},(_,index) => ({...row,stem:'item-'+index}))),
    pack,key => key).length,100)
})

test('workbooks reject formula prefixes, XML escapes and oversized text with a JSON fallback', () => {
  for (const stem of ['=SUM(A1:A9)','+1','-12','@external','_x000D_']) {
    assert.throws(() => itemExport([{...row,stem}],pack,'xlsx'), error => error.issue === 'excel')
    assert.equal(JSON.parse(exportText([{...row,stem}]))[0].stem,stem)
  }
  assert.throws(() => itemExport([{...row,fields:{long:'x'.repeat(33000)}}],pack,'xlsx'),error => error.issue === 'excel')
})

test('invalid batch boundaries, actor facts, malformed numeric data and duplicate payloads fail closed', () => {
  for (const rows of [[],Array(101).fill(row),[row,row],[{...row,fields:{nested:{token:'sensitive-test'}}}],
    [{...row,stem:'hidden\u0000'}],[{...row,kind:'OTHER'}],[{...row,packCode:'other'}],
    [{...row,fields:{quantity:Infinity}}],[{...row,fields:{large:'x'.repeat(2*1024*1024)}}]]) {
    assert.throws(() => exportText(rows),ItemExportError)
  }
  const page = readFileSync(new URL('../src/views/AdminItemView.vue',import.meta.url),'utf8')
  assert.match(page,/LocalCourseItemExport && session.isAuthenticated && canRead && canWrite && state === 'ready'/)
  assert.match(page,/LocalCourseItemExport = import.meta.env.DEV .*hostname === "127.0.0.1"/)
})
