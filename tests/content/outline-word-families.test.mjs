import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {wordFamilies,supplementOutline,reviseOutline} from '../../scripts/content/outline-word-families.mjs'
import {buildCurriculum} from '../../scripts/content/local-curriculum.mjs'

function source() {
  const {lessons}=buildCurriculum()
  return {book:{chapters:['A1','A2','B1'].map(level=>({
    level,lessons:lessons.filter(l=>l.level===level).map(unit=>({
      contentCode:unit.id.replace(/^local\.en\./,'lab.practice.'),
      words:unit.words.map(word=>({headword:word.headword,forms:[],derivations:[],synonyms:[],
        collocations:[word.phrase],examples:[word.translation]}))
    }))
  }))}}
}

test('word family notes follow the actual sense and retain optional gaps',()=>{
  const entries=wordFamilies()
  assert.equal(entries.size,450)
  assert.match(entries.get('hear').forms[0],/heard/)
  assert.match(entries.get('change').forms[0],/零钱.*不可数/)
  assert.match(entries.get('ring').forms[0],/rang · rung/)
  assert.match(entries.get('direct').synonyms[0],/经停/)
  assert.deepEqual(entries.get('pencil').synonyms,[])
  const input=source()
  const before=structuredClone(input)
  const result=supplementOutline(input)
  assert.deepEqual(result.added,{forms:450,derivations:304,synonyms:414})
  assert.deepEqual(result.covered,result.added)
  assert.deepEqual(input,before)
  const second=supplementOutline({book:result.book})
  assert.deepEqual(second.added,{forms:0,derivations:0,synonyms:0})
  assert.deepEqual(second.book,result.book)
})

test('an editor can reorder lessons or supply custom fields without losing them',()=>{
  const input=source()
  input.book.chapters[0].lessons.reverse()
  const entry=input.book.chapters[0].lessons[0].words[2]
  entry.forms=['a protected entry']
  entry.synonyms=['an edited contrast']
  const {book}=supplementOutline(input)
  const after=book.chapters[0].lessons[0].words[2]
  for (const key of ['headword','forms','synonyms','collocations','examples']) assert.deepEqual(after[key],entry[key])
})

test('explicit errata refuse another edition and never rewrite custom content',()=>{
  const {book}=supplementOutline(source())
  const flight=book.chapters.flatMap(c=>c.lessons.flatMap(l=>l.words)).find(w=>w.headword==='flight')
  assert.match(flight.synonyms[0],/定期运行/)
  assert.throws(()=>reviseOutline({book}),/Conflicting revision/)
  flight.synonyms=['Unrelated local edit']
  assert.throws(()=>reviseOutline({book}),/Conflicting revision/)
  assert.deepEqual(flight.synonyms,['Unrelated local edit'])
})

test('reject missing or duplicated lessons, shifted senses and edited column structure',()=>{
  for (const damage of [
    lessons=>lessons.pop(),
    lessons=>lessons[1]=lessons[0],
    lessons=>lessons[1].words.reverse(),
    lessons=>lessons[0].words[0].headword='unknown',
    lessons=>lessons[0].words[0].forms=null,
  ]) {
    const input=source()
    damage(input.book.chapters[0].lessons)
    assert.throws(()=>supplementOutline(input))
  }
  const rows=readFileSync(new URL('../../scripts/content/outline-word-families.tsv',import.meta.url),'utf8')
  for (const value of ['','-','<markup>','abc\tdef','x'.repeat(91)])
    assert.throws(()=>wordFamilies(rows.replace('offices',value)))
})
