export type SourceParagraph={text:string;translation:string}
export type SourceQuestion={itemId:number;stem:string;options:string[];answerIndex:number;block:number}
export type ReadingSet={articleId:number;summary:string;level:string;blocks:SourceParagraph[];questions:SourceQuestion[]}
const validId=(id:number)=>Number.isSafeInteger(id)&&id>0&&id<=999999999999999&&!(id>=266001&&id<=266010)
const text=(s:string,n:number)=>!!s.trim()&&s.length<=n
export function readingQuestion():SourceQuestion {
  return {itemId:nextId(),stem:'',options:['',''],answerIndex:-1,block:-1}
}
export function blankReading():ReadingSet {
  return {articleId:nextId(),summary:'',level:'A1',blocks:[{text:'',translation:''}],questions:[readingQuestion()]}
}
function nextId(){
  const [prefix,suffix]=crypto.getRandomValues(new Uint32Array(2))
  return 400000000000000+(prefix%100000)*4294967296+suffix
}
export function removeBlock(set:ReadingSet,index:number){
  if(set.blocks.length<=1||index<0||index>=set.blocks.length)return
  set.blocks.splice(index,1)
  for(const q of set.questions){
    if(q.block===index)q.block=-1
    else if(q.block>index)q.block--
  }
}
export function readingIssue(set:ReadingSet,code:string){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,110}$/.test(code) || !validId(set.articleId))return 'blankRequired'
  if(!text(set.summary,2048)||!set.blocks.length||set.blocks.length>100||
    set.blocks.some(p=>!text(p.text,4096)||!text(p.translation,4096)))return 'needParagraphs'
  if(!/^[ABC][12]$/.test(set.level))return 'invalidLevel'
  const ids=new Set<number>([set.articleId])
  if(!set.questions.length||set.questions.length>100)return 'needStem'
  for(const q of set.questions){
    if(!validId(q.itemId)||ids.has(q.itemId)||!text(q.stem,2048))return 'needStem'
    ids.add(q.itemId)
    if(q.options.length<2||q.options.length>8||q.options.some(s=>!text(s,512))
      ||new Set(q.options.map(s=>s.trim().normalize('NFKC').toLowerCase())).size!==q.options.length)return 'badOptions'
    if(!Number.isInteger(q.answerIndex)||!q.options[q.answerIndex])return 'needAnswer'
    if(!Number.isInteger(q.block)||!set.blocks[q.block])return 'badEvidence'
  }
}
export function compileReading(set:ReadingSet,code:string) {
  if(readingIssue(set,code))throw new Error('INVALID_READING_SET')
  return {
    summary:set.summary.trim(),contentLocale:'en-US',targetLevel:set.level,
    items:[{itemCode:code+'.intro',itemType:'SENTENCE',displayOrder:1,stimulusRef:'text:'+code,
      definition:{skill:'READING',phase:'GOAL'},displayText:set.summary.trim()}],
    readingArticle:{articleId:set.articleId,blocks:set.blocks.map(b=>({text:b.text.trim(),translation:b.translation.trim()}))},
    gradableQuestions:set.questions.map(q=>({
      itemId:q.itemId,stem:q.stem.trim(),options:q.options.map((value,i)=>({optionId:'abcdefgh'[i],label:value.trim()})),
      answerRule:{correctOption:'abcdefgh'[q.answerIndex]},evidenceBlockId:'block-'+(q.block+1),
    })),
  }
}
