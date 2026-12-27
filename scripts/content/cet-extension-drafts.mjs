// L13-04 / L14-04. Offline editorial material only. No authorization, import or publisher access.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync,readFileSync,writeFileSync } from 'node:fs'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { choice,questionGroup } from './local-curriculum.mjs'

const names=['cet4','cet6']
const groups=['listening.detail','listening.purpose','grammar.modal-perfect','grammar.relative-preposition',
  'correction.agreement','vocabulary.context','reading.detail','reading.inference','reading.evidence']
const grammar=['grammar.inversion','grammar.perfect-infinitive','correction.parallelism']
const length=text=>text.trim().split(/\s+/u).length
const normalized=text=>text.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim()
const hash=object=>createHash('sha256').update(JSON.stringify(object)).digest('hex')
function strict(item,keys){
  assert(item && typeof item==='object' && !Array.isArray(item))
  assert.deepEqual(Object.keys(item).sort(),keys.split(' ').sort())
}
function text(input,max=1024) {
  assert(typeof input==='string' && input.length && input===input.trim() && input.length<=max)
  assert(!/[<>@]|:\/\/|[\u0000-\u0009\u000b-\u001f\u007f]|\p{Cf}/u.test(input))
  return input
}
function range(value,min,max){ assert(Number.isInteger(value) && value>=min && value<=max) }
function unique(seen,value) { const key=normalized(value);assert(!seen.has(key),'Repeated task or text');seen.add(key) }
export const cetSources=()=>names.map(name=>JSON.parse(readFileSync(
  new URL('../../content/assessments/cet-extension-'+name+'.json',import.meta.url),'utf8')))

export function buildExtensions(inputs=cetSources()){
  assert.equal(inputs.length,2)
  const seen=new Set()
  return inputs.map((item,index)=>{
    strict(item,'code exam level title version provenance calibration feedback listening article groups translation writing')
    const name=names[index]
    const sections=[...groups]
    if(index===1) sections.splice(2,3,...grammar)
    assert.equal(item.code,'cet-extension-'+name)
    assert.equal(item.exam,name.toUpperCase())
    assert.equal(item.level,index===0?'B2':'C1')
    assert.equal(item.version,1)
    assert.equal(item.calibration,'PENDING')
    assert.equal(item.feedback,'SELF_CHECK_NO_SCORE')
    assert.deepEqual(item.provenance,{sourceCode:'LOCAL-EN-EDITORIAL-V1',licenseCode:'PENDING-REVIEW',status:'draft',
      allowsLearning:false,review:'PENDING',origin:'AI_ASSISTED_ORIGINAL',model:'GPT-6 (Codex)',
      prompt_version:'local-cet-extension-1.0.0',media:[],reviewer:null})
    text(item.title)
    assert.equal(item.listening.length,3)
    for (const clip of item.listening) {
      strict(clip,'title status audioAssetId script')
      assert.equal(clip.audioAssetId,null)
      assert.equal(clip.status,'UNMEASURED')
      text(clip.title)
      range(clip.script.length,2,12)
      for(const block of clip.script) unique(seen,text(block))
      range(length(clip.script.join(' ')),index===0?100:150,index===0?160:230)
    }
    strict(item.article,'title blocks')
    text(item.article.title)
    range(item.article.blocks.length,6,12)
    for(const block of item.article.blocks) unique(seen,text(block))
    range(length(item.article.blocks.join(' ')),index===0?450:650,index===0?620:850)
    strict(item.groups,sections.join(' '))
    const questions=sections.flatMap((group,n)=>{
      const rows=item.groups[group]
      assert.equal(rows.length,3)
      const audio=group.startsWith('listening.')
      const reading=group.startsWith('reading.')
      const skill=item.code+'.'+group
      const tasks=rows.map((fields,i)=>{
        assert.equal(fields.length,audio||reading?7:6)
        const [stem,key,second,third,cn,en,paragraphs]=fields
        unique(seen,text(stem))
        assert.equal(new Set([key,second,third].map(value=>normalized(text(value,512)))).size,3)
        assert(/\p{Script=Han}/u.test(text(cn)) && /[a-z]/iu.test(text(en)))
        if(group.startsWith('grammar.')) assert.equal(stem.split('___').length,2)
        if(group.startsWith('correction.')) assert.equal(stem.match(/\[[^\]]+\]/gu)?.length,1)
        const task=choice(item.code+'.g'+(n+1)+'.q'+(i+1),stem,[key,second,third],{'zh-CN':cn,'en-US':en})
        assert.equal(task.options.find(o=>o.optionId===task.answerRule.correctOption).label,key)
        if(audio || reading) {
          const source=audio?item.listening[i].script:item.article.blocks
          assert(Array.isArray(paragraphs) && paragraphs.length>0 && new Set(paragraphs).size===paragraphs.length)
          for(const ref of paragraphs) range(ref,1,source.length)
          task.passage=audio?i+1:4
          task.evidenceBlocks=[...paragraphs]
        }
        return {...task,status:audio?'UNMEASURED':'DRAFT'}
      })
      return questionGroup(skill,item.level,tasks)
    })
    strict(item.translation,'prompt references check')
    strict(item.writing,'prompt reference check')
    assert(/\p{Script=Han}/u.test(text(item.translation.prompt)))
    assert.equal(item.translation.references.length,2)
    for(const sentence of item.translation.references) {
      unique(seen,text(sentence,1800))
      range(length(sentence),45,155)
    }
    text(item.writing.prompt)
    unique(seen,text(item.writing.reference,2048))
    range(length(item.writing.reference),index===0?120:150,index===0?180:220)
    for(const task of [item.translation,item.writing]) {
      assert.equal(task.check.length,3)
      for(const row of task.check) assert(/\p{Script=Han}/u.test(text(row)))
    }
    const {groups:raw,...paper}=item
    return {...paper,questions}
  })
}

// Only visible prompts, option labels and passage numbers leave this module for a blind review.
// The digest binds the wording as well as the private key and evidence used in verification.
export function blindPackage(papers=buildExtensions()) {
  const passages=[],tasks=[],production=[]
  for(const paper of papers) {
    const base=passages.length
    passages.push(...paper.listening.map(clip=>clip.script),paper.article.blocks)
    for(const question of paper.questions) {
      tasks.push({index:tasks.length+1,stem:question.stem,options:question.options.map(option=>option.label),
        ...(question.passage?{passage:base+question.passage}:{})})
    }
    production.push({exam:paper.exam,translation:paper.translation.prompt,writing:paper.writing.prompt})
  }
  return {revision:hash(papers),passages,tasks,production}
}

export function checkBlind(submission,papers=buildExtensions()) {
  strict(submission,'revision answers')
  const expected=papers.flatMap(item=>item.questions).map(q=>q.answerRule.correctOption)
  assert.equal(submission.revision,hash(papers),'Review package changed')
  assert(typeof submission.answers==='string' && /^[abc]{54}$/.test(submission.answers))
  return {count:expected.length,disagreements:expected.flatMap((answer,i)=>submission.answers[i]===answer?[]:[i+1])}
}
function reviewFile(name) {
  assert(/^[a-z][a-z0-9-]{1,63}\.json$/.test(name))
  const dir=fileURLToPath(new URL('../../.runtime/phase2-lexicon/',import.meta.url))
  for(const path of [fileURLToPath(new URL('../../.runtime/',import.meta.url)),dir]) {
    const info=lstatSync(path);assert(info.isDirectory() && !info.isSymbolicLink())
  }
  return dir+name
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2)
  const papers=buildExtensions()
  const metrics=papers.map(p=>({exam:p.exam,level:p.level,readingWords:length(p.article.blocks.join(' ')),
    writingWords:length(p.writing.reference),questions:p.questions.length,unmeasured:p.questions.filter(q=>q.status==='UNMEASURED').length}))
  if(args.length) {
    assert.equal(args.length,2)
    const path=reviewFile(args[1])
    if(args[0]==='--blind') writeFileSync(path,JSON.stringify(blindPackage(papers)),{flag:'wx',mode:0o600})
    else {
      assert.equal(args[0],'--check')
      const info=lstatSync(path)
      assert(info.isFile() && info.nlink===1 && info.size<=1024)
      const review=checkBlind(JSON.parse(readFileSync(path,'utf8')),papers)
      if(review.disagreements.length) process.exitCode=1
      console.log(JSON.stringify(review))
    }
  }
  console.log(JSON.stringify({distribution:'OFFLINE_ONLY',licensed:false,metrics}))
}
