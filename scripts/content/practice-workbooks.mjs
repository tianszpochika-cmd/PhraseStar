// R1-025/043/051/070. Supplemental reading and grammar, never an automatic release.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { buildCurriculum,choice,exerciseOf,questionGroup,readingDraftOf } from './local-curriculum.mjs'
import { buildAdvanced } from './advanced-curriculum.mjs'
import { compilePilot,pilotSource } from './lexical-pilot.mjs'
import { coverage } from './lexical-coverage.mjs'

const library=fileURLToPath(new URL('../../content/curriculum/practice/',import.meta.url))
const review=fileURLToPath(new URL('../../.runtime/editorial-workbooks/',import.meta.url))
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const clean=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const bands={A1:[28,85],A2:[45,120],B1:[70,165],B2:[105,215],C1:[135,260],C2:[165,330]}
const levels=Object.keys(bands)
const originals=[buildCurriculum(),buildAdvanced(),...['pilot','frequent-02','upper-03'].map(name=>compilePilot(pilotSource(name)))]
const prior=originals.flatMap(c=>c.lessons)
function valid(value,size=512) {
  assert(typeof value==='string' && value===value.trim() && value.length>0 && value.length<=size &&
    !/[<>@\u0000-\u001f]|https?:\/\//iu.test(value),'Invalid editorial text')
  return value
}
function cn(text) {
  assert(/\p{Script=Han}/u.test(valid(text,1024)),'Chinese copy is missing')
  return text
}
function unique(set,key) {
  assert(!set.has(key),'Repeated material: '+String(key).slice(0,75))
  set.add(key)
}
export function sources() {
  return readdirSync(library).filter(name=>/^[abc][12]-[0-9]{2}\.json$/.test(name)).sort()
    .flatMap(name=>{
      const rows=JSON.parse(readFileSync(join(library,name),'utf8'))
      assert(Array.isArray(rows) && rows.length>0)
      return rows.map(row=>({...row,level:name.slice(0,2).toUpperCase(),file:name.slice(0,-5)}))
    })
}
export function workbooks(input=sources()) {
  const articleIds=new Set(prior.map(u=>u.article.articleId))
  const titles=new Set(prior.map(u=>clean(u.title)))
  const paragraphs=new Set(prior.flatMap(u=>u.article.blocks.map(b=>clean(b.text))))
  const stems=new Set(originals.flatMap(c=>[...c.placement.flatMap(p=>p.questions.map(q=>clean(q.stem))),
    ...c.lessons.flatMap(u=>[...u.grammar.questions,...u.article.reading,...u.words.flatMap(w=>w.questions)].map(q=>clean(q.stem)))]))
  const topics=new Set(prior.map(u=>clean(u.grammar.topic)))
  function task(id,row,why) {
    assert(Array.isArray(row)&&row.length===4)
    for (const field of row) valid(field)
    unique(stems,clean(row[0]))
    assert.equal(new Set(row.slice(1).map(clean)).size,3,'Choices must differ: '+id)
    return choice(id,row[0],row.slice(1),why)
  }
  const units=input.map(row=>{
    assert.deepEqual(Object.keys(row).sort(),['blocks','file','goal','grammar','level','number','placement','reading','title'])
    const {level,number,blocks,reading,grammar,placement}=row
    assert(levels.includes(level)&& Number.isInteger(number)&&number>0&&number<=99)
    const articleId=460000+levels.indexOf(level)*100+number
    const id='local.en.practice.'+level.toLowerCase()+'.'+number
    unique(articleIds,articleId)
    unique(titles,clean(valid(row.title)))
    cn(row.goal)
    assert.equal(blocks.length,3)
    const article={articleId,blocks:blocks.map((pair,i)=>{
      assert.equal(pair.length,2)
      const text=valid(pair[0],1024)
      assert(/[a-z]/i.test(text))
      unique(paragraphs,clean(text))
      return {blockId:'block-'+(i+1),text,translation:cn(pair[1])}
    }),reading:[]}
    const count=blocks.flatMap(([text])=>text.split(/\s+/)).length
    const [min,max]=bands[level]
    assert(count>=min && count<=max,id+' has '+count+' words')
    assert([3,6].includes(reading.length))
    for(let i=0;i<reading.length;i+=3) {
      const skill=id+(i?'.interpret':'.detail')
      article.reading.push(...questionGroup(skill,level,reading.slice(i,i+3).map((q,j)=>{
        assert.equal(q.length,5)
        return {...task(skill+'.'+(j+1),q.slice(0,4),cn(q[4])),itemId:articleId*100+i+j+1,evidenceBlockId:'block-'+(j+1)}
      })))
    }
    assert(Array.isArray(grammar)&&grammar.length===6)
    const [topic,rule,error,...groups]=grammar
    unique(topics,clean(cn(topic)))
    cn(rule);cn(error)
    const questions=groups.flatMap(([explanation,...items],i)=>{
      const skill=id+'.grammar.'+(i+1)
      assert.equal(items.length,3)
      return questionGroup(skill,level,items.map((fields,j)=>task(skill+'.'+(j+1),fields,cn(explanation))))
    })
    assert.equal(placement.length,7)
    const [dimension,stem,a,b,c,zh,en]=placement
    assert(['VOCABULARY','BASIC_GRAMMAR','READING'].includes(dimension))
    assert(/[a-z]/i.test(valid(en)))
    const candidate={...task(id+'.placement',[stem,a,b,c],{'zh-CN':cn(zh),'en-US':en}),dimension,level,
      maxScore:10,scoringVersion:'p1-choice-v1',status:'DRAFT',calibration:'PENDING',feedback:'AFTER_COMPLETION'}
    return {id,title:row.title,level,goal:row.goal,article,grammar:{topic,rule,error,questions},
      placement:candidate,version:1,file:row.file,status:'draft'}
  })
  const proof={...originals[0].provenance,prompt_version:'reading-grammar-workbook-v1',allowsLearning:false,
    input:[...new Set(units.map(u=>'content/curriculum/practice/'+u.file+'.json'))]}
  return {version:1,provenance:proof,units}
}
export function drafts(pack=workbooks()) {
  const {sourceCode,licenseCode}=pack.provenance
  assert.equal(licenseCode,'PENDING-REVIEW')
  const items=pack.units.flatMap(unit=>[
    {kind:'GRAMMAR_POINT',stem:unit.grammar.topic,sourceCode,licenseCode,
      fields:{rule:unit.grammar.rule,commonError:unit.grammar.error,cefr:unit.level,lesson:unit.id}},
    ...unit.grammar.questions.map(exerciseOf)
  ]).map(item=>({contentCode:'VOCAB-PHASE1',item}))
  const batches=[]
  for(let i=0;i<items.length;i+=100)batches.push({items:items.slice(i,i+100),dryRun:true})
  return {batches,readings:pack.units.map(u=>readingDraftOf(u,true)),placement:pack.units.map(u=>u.placement)}
}
function sheet(pack,file) {
  const selected=pack.units.filter(u=>u.file===file)
  assert(selected.length,'Missing workbook')
  const passages=selected.map(u=>u.article.blocks.map(b=>b.text))
  const keyed=selected.flatMap((u,i)=>[...u.article.reading.map(t=>({...t,passage:i+1})),...u.grammar.questions,u.placement])
  const tasks=keyed.map((q,i)=>({index:i+1,stem:q.stem,options:q.options.map(o=>o.label),...(q.passage?{passage:q.passage}:{})}))
  return {revision:sha(selected),passages,tasks,answers:keyed.map(t=>t.answerRule.correctOption)}
}
export function blind(pack,file) {
  const {answers,...exam}=sheet(pack,file)
  return exam
}
export function grade(pack,file,entry) {
  const key=sheet(pack,file)
  assert.equal(entry.revision,key.revision,'Workbook changed')
  const answers=entry.answers.replace(/\s+/g,'').toLowerCase()
  assert(/^[abc]+$/.test(answers) && answers.length===key.answers.length,'One answer required per question')
  const wrong=key.answers.flatMap((a,i)=>a===answers[i]?[]:[i+1])
  return {revision:key.revision,questions:answers.length,matches:answers.length-wrong.length,wrong,allowsLearning:false}
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [action,file]=process.argv.slice(2)
  const pack=workbooks()
  assert(process.argv.length<=4 && (!file||/^[abc][12]-[0-9]{2}$/.test(file)))
  if(action==='--blind'||action==='--check') {
    assert(file)
    mkdirSync(review,{recursive:true})
    const path=join(review,file+'.json')
    if(action==='--blind') {
      const exam=blind(pack,file)
      const dest=existsSync(path)?join(review,file+'-'+exam.revision.slice(0,8)+'.json'):path
      if(!existsSync(dest)) writeFileSync(dest,JSON.stringify(exam,null,2),{flag:'wx',mode:0o600})
      else assert.deepEqual(JSON.parse(readFileSync(dest,'utf8')),exam)
      console.log(JSON.stringify({dest,count:exam.tasks.length}))
    } else {
      const receipt=grade(pack,file,JSON.parse(readFileSync(join(review,file+'.answers.json'),'utf8')))
      console.log(JSON.stringify(receipt))
      if(receipt.wrong.length)process.exitCode=1
    }
  } else {
    assert(!action)
    const n=pack.units.length
    const extra={grammarTopics:n,grammarQuestions:n*9,readings:n,
      readingQuestions:pack.units.reduce((s,u)=>s+u.article.reading.length,0),placement:n}
    const base=coverage().total
    const total=Object.fromEntries(Object.entries(extra).map(([k,v])=>[k,base[k]+v]))
    const artifact=drafts(pack)
    console.log(JSON.stringify({extra,total,batches:artifact.batches.length,revision:sha(pack),allowsLearning:false}))
  }
}
