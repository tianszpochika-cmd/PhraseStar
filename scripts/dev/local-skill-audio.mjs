// L55. Build an operator-pinned, local-only synthetic audio inventory. The
// source pack is not authority to play a clip. Content rechecks every read.
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {existsSync,lstatSync,mkdirSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {root,safeDirectory,secureLocalDirectory} from './windows/local.mjs'
import {practiceUnits,workbookPracticeUnits} from '../content/local-practice-units.mjs'
import {workbooks} from '../content/practice-workbooks.mjs'

const [mode,id,...extra]=process.argv.slice(2)
assert(!extra.length && ['--training','--words','--finalize','--check'].includes(mode))
assert.match(id,/^[0-9a-f]{12}$/)
const dir=join(root,'.runtime','local-skill-audio-'+id)
safeDirectory(join(root,'.runtime'))
if(!existsSync(dir) && mode==='--training') {
  mkdirSync(dir,{mode:0o700})
  secureLocalDirectory(dir)
}
safeDirectory(dir)
const hash=input=>createHash('sha256').update(input).digest('hex')
function read(name,max=2_000_000) {
  const path=join(dir,name),info=lstatSync(path)
  assert(info.isFile() && !info.isSymbolicLink() && info.nlink===1 && info.size>0 && info.size<=max)
  return readFileSync(path)
}
function build(kind,ref,source) {
  const text=source.normalize('NFC').trim().replace(/\s+/gu,' ')
  assert(text && text.length<=1500 && !/[\x00-\x1f<>]/u.test(text))
  assert.match(ref,/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/)
  const content=hash(text)
  const clip=hash(['LOCAL_SKILL_AUDIO_V1',kind,ref,content].join('|'))
  return [clip,kind,ref,content,text]
}
function training() {
  const rows=[]
  const local=file=>JSON.parse(readFileSync(join(root,'services/content-service/src/main/resources/local-skills',file),'utf8'))
  const phonetics=local('phonetics-v1.json')
  for(const [index,line] of local('local-skills-v1.json').dictation.entries())rows.push(build('REFERENCE',String(index),line))
  for(const item of phonetics.items)rows.push(build('SOUND',String(item.phonemeId),item.exampleWord))
  for(const p of phonetics.pairs)for(const side of ['left','right'])rows.push(build('PAIR',p.pairId+':'+side,p[side+'Word']))
  for(const item of [...practiceUnits(),...workbookPracticeUnits(workbooks())]) {
    for(const [index,block] of item.content.readingArticle.blocks.entries())rows.push(build('COURSE',item.contentCode+':'+index,block.text))
  }
  assert.equal(rows.length,898)
  return rows
}
function words() {
  const rows=read('word-input.tsv').toString('utf8').trimEnd().split('\n').map(line=>{
    const [ref,word,...extra]=line.split('\t')
    assert(!extra.length && /^[a-z][a-z -]{0,127}$/.test(word) && ref==='lv_'+hash('trial-en|'+word).slice(0,32))
    return build('WORD',ref,word)
  })
  assert.equal(rows.length,5000)
  return rows
}
function check(row) {
  const bytes=read(row[0]+'.wav',5292044)
  assert(bytes.length>2248 && bytes.readUInt32LE(4)===bytes.length-8 && bytes.length%2===0)
  assert(bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,16)==='WAVEfmt '
    && bytes.readUInt32LE(16)===16 && bytes.readUInt16LE(20)===1 && bytes.readUInt16LE(22)===1
    && bytes.readUInt32LE(24)===22050 && bytes.readUInt32LE(28)===44100 && bytes.readUInt16LE(32)===2
    && bytes.readUInt16LE(34)===16 && bytes.toString('ascii',36,40)==='data'
    && bytes.readUInt32LE(40)===bytes.length-44 && bytes.subarray(44).some(b=>b!==0))
  return [...row.slice(0,4),hash(bytes),bytes.length].join('\t')
}
function manifest(name,data,create) {
  const text=data.toSorted().join('\n')+'\n',path=join(dir,name)
  if(create && !existsSync(path))writeFileSync(path,text,{mode:0o600,flag:'wx'})
  assert(read(name).toString('utf8')===text,'changed manifest')
  return hash(text)
}
function render(group,rows) {
  assert.equal(new Set(rows.map(r=>r[0])).size,rows.length)
  const remaining=rows.filter(r=>!existsSync(join(dir,r[0]+'.wav')))
  if(remaining.length) {
    const inputName=group+'-'+randomBytes(8).toString('hex')+'.tsv'
    const input=join(dir,inputName)
    writeFileSync(input,remaining.map(r=>r.join('\t')).join('\n')+'\n',{flag:'wx',mode:0o600})
    try {
      const ps=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',
        join(root,'scripts/dev/local-skill-audio.ps1'),'-RunId',id,'-InputName',inputName],
        {encoding:'utf8',windowsHide:true,timeout:1200000})
      if(ps.status!==0)throw Error('Speech rendering failed '+(ps.error?.code??ps.status)+' '+ps.stderr.slice(0,600))
    }finally {unlinkSync(input)}
  }
  const digest=manifest(group+'.tsv',rows.map(check),true)
  return {group,count:rows.length,newClips:remaining.length,digest}
}
let report
if(mode==='--training')report=render('training',training())
else if(mode==='--words')report=render('words',words())
else {
  const sources=training().map(check),vocabulary=words().map(check)
  manifest('training.tsv',sources,false)
  manifest('words.tsv',vocabulary,false)
  const all=[...sources,...vocabulary]
  assert.equal(new Set(all.map(line=>line.slice(0,64))).size,all.length)
  report={count:all.length,digest:manifest('manifest.tsv',all,mode==='--finalize')}
}
console.log(JSON.stringify({result:'PASS',...report}))
