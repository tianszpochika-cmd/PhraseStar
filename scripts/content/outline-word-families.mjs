// L34. Only prepare a new JSON import. This process cannot save or publish an outline.
import assert from 'node:assert/strict'
import {lstatSync, readFileSync, writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {buildCurriculum} from './local-curriculum.mjs'

const fields=['forms','derivations','synonyms']
const source=new URL('./outline-word-families.tsv',import.meta.url)
const lessons=buildCurriculum().lessons
const byCode=new Map(lessons.map(unit=>[unit.id.replace(/^local\.en\./,'lab.practice.'),unit]))
const heads=lessons.flatMap(unit=>unit.words.map(word=>word.headword))

export function wordFamilies(text=readFileSync(source,'utf8')) {
  const [header,...rows]=text.replace(/\r?\n$/,'').split(/\r?\n/)
  assert.deepEqual(header.split('\t'),['headword',...fields])
  assert.equal(rows.length,450)
  const words=new Map()
  for (const [index,line] of rows.entries()) {
    const [head,...values]=line.split('\t')
    assert.equal(head,heads[index],'Check the headword and sense at row '+(index+2))
    assert(!words.has(head))
    assert.equal(values.length,fields.length)
    assert(values[0]!=='-')
    const entry={}
    for (const [i,value] of values.entries()){
      assert(value && value===value.trim() && value.length<=90)
      assert(!/[<>@\p{C}]|:\/\/|javascript:|data:|www\./iu.test(value))
      entry[fields[i]]=value==='-'?[]:[value]
    }
    words.set(head,entry)
  }
  return words
}

// The optional editorial errata apply only to the exact first-edition strings.
// A locally edited entry is a conflict, never a reason to overwrite the edit.
const previous=[
  ['flight','synonyms','service 可指按时运行的航班或班车'],
  ['star','derivations','starry 星星般的'],
  ['show','synonyms','programme 可指电视或广播节目'],
  ['towel','derivations','towelling 毛巾布'],
  ['cap','synonyms','hat 泛指帽子，cap 常指有帽舌的软帽'],
  ['pencil','derivations','pencilled 用铅笔写的，也拼作 penciled'],
  ['center','synonyms','middle 常指某一区域的中间部分'],
  ['appointment','derivations','appoint 任命、约定'],
  ['fountain','synonyms','drinking fountain 指供人直接饮水的装置'],
]
export function reviseOutline(copy) {
  const {book,added,covered}=supplementOutline(copy)
  assert.deepEqual(added,{forms:0,derivations:0,synonyms:0})
  const rows=new Map(book.chapters.flatMap(c=>c.lessons.flatMap(l=>l.words.map(w=>[w.headword,w]))))
  const corrected=wordFamilies()
  for(const [word,key,old] of previous) {
    const row=rows.get(word)
    assert.deepEqual(row[key],[old],'Conflicting revision for '+word)
    row[key]=corrected.get(word)[key].slice()
  }
  return {book,corrected:previous.length,covered}
}

export function supplementOutline(copy) {
  assert.deepEqual(Object.keys(copy),['book'])
  const book=structuredClone(copy.book)
  const words=wordFamilies()
  const seen=new Set()
  const added={forms:0,derivations:0,synonyms:0}
  const covered={...added}
  assert.equal(book.chapters.length,3)
  for (const chapter of book.chapters) {
    assert.equal(chapter.lessons.length,30)
    for (const unit of chapter.lessons) {
      const original=byCode.get(unit.contentCode)
      assert(original && original.level===chapter.level && !seen.has(unit.contentCode))
      seen.add(unit.contentCode)
      assert.deepEqual(unit.words.map(w=>w.headword),original.words.map(w=>w.headword))
      for (const entry of unit.words) {
        const family=words.get(entry.headword)
        for (const name of fields) {
          const current=entry[name]
          assert(Array.isArray(current) && current.length<=6 &&
            current.every(v=>typeof v==='string'&&v.trim() && v.length<=90))
          if (!current.length && family[name].length) {
            entry[name]=family[name].slice()
            added[name]++
          }
          if(entry[name].length)covered[name]++
        }
      }
    }
  }
  assert.equal(seen.size,byCode.size)
  return {book,added,covered}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const revision=process.argv[2]==='--revise'
  const [input,output,...extra]=process.argv.slice(revision?3:2)
  assert(!extra.length && input?.endsWith('.json') && output?.endsWith('.json'),
    'Pass an exported local-outline.json and a new JSON file name.')
  const file=lstatSync(input)
  assert(file.isFile() && file.size>0 && file.size<8*1024*1024)
  const {book,added,corrected,covered}=(revision?reviseOutline:supplementOutline)(JSON.parse(readFileSync(input,'utf8')))
  writeFileSync(output,JSON.stringify({book},null,2)+'\n',{flag:'wx',mode:0o600})
  console.log(JSON.stringify({scope:'OFFLINE_OUTLINE_COPY',added,corrected,covered}))
}
