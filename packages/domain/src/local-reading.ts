import type { B3ReadingArticle, B3ReadingQuestion, B3DictionaryEntry, LocalReadingHistoryItem, LocalReadingPosition, LocalReadingUpdate, LibraryEntryCreateRequest } from '../../contracts/generated/openapi'
import { parsePracticeReview, type PracticeReview } from '../../api-client/src/verified-practice'
import { workbookSubmission, workbookLevels } from './local-workbook'

export const levels = workbookLevels
type Level = typeof levels[number]
type Pin = { articleId:number, contentVersionId:number }
type Card = Pin & { title:string, cefrLevel:Level }
type Article = B3ReadingArticle & { practiceRef:{contentCode:string,contentVersionId:number} }
type Question = Omit<B3ReadingQuestion,'questionType'> & Pin & {
  practiceRef:{contentCode:string,contentVersionId:number,questionItemId:string}
  chosen?:string, submission?:string, report?:string, review?:PracticeReview
}
type Entry = {entryId:number,item:{itemType:string,vocabId:string},collectionStatus:string}
type Word = B3DictionaryEntry & { vocabularyId:string, entry?:Entry }
type Failure = 'auth'|'denied'|'expired'|'changed'|'network'|'rate'
type Page<T> = {data:{items:T[]},meta:{hasMore:boolean,nextCursor?:string|null}}
export type ReaderIO = {
  call:<T>(route:string, method?:'GET'|'POST'|'PUT'|'DELETE',body?:object,key?:string)=>Promise<T>
  allowed:()=>boolean
}
export type ReadingState = {
  level:Level, cards:Card[], recent:LocalReadingHistoryItem[], more?:string, earlier?:string
  article?:Article, progress?:LocalReadingPosition, index:number, busy:boolean, error?:Failure
  word?:Word, missing?:string, questions:Question[], translation:boolean, notes:boolean, size:number
}
export function readerState():ReadingState {
  return {level:'A1',cards:[],recent:[],questions:[],busy:false,index:0,translation:false,notes:true,size:0}
}
function requireMatch(value:unknown):asserts value {
  if(!value) throw {status:409}
}
function same(a:Pin,b:Pin) {
  return a.articleId===b.articleId && a.contentVersionId===b.contentVersionId
}
function pin(value:Pin) {
  return Number.isSafeInteger(value.articleId) && value.articleId>0 && Number.isSafeInteger(value.contentVersionId) && value.contentVersionId>0
}
function code(value:Article) {
  return value.practiceRef?.contentCode
}
function resultStatus(reason:unknown) {
  return Number((reason as {status?:number})?.status)
}
function next<T>(page:Page<T>,cursor?:string) {
  const {nextCursor,hasMore}=page.meta
  requireMatch(Array.isArray(page.data?.items) && typeof hasMore==='boolean' && !!nextCursor===hasMore)
  if (!hasMore) return
  requireMatch(typeof nextCursor==='string' && nextCursor!==cursor)
  return nextCursor
}
export function wordPieces(body:string) {
  return body.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*)/u).filter(Boolean).map(value=>({value,word:/^[A-Za-z]/u.test(value)}))
}
export function evidenceIndex(article:B3ReadingArticle,q:Pick<Question,'articleId'|'contentVersionId'|'evidenceBlockId'|'report'>) {
  return same(article,q) && q.report && q.evidenceBlockId ? article.blocks.findIndex(b=>b.blockId===q.evidenceBlockId) : -1
}
const articles='/reading/articles'
const progress='/learning/reading/local/progress'
const history='/learning/reading/local/history'
const library='/vocab/library'
const assessment='/assessment/sessions'
const unique=()=>crypto.randomUUID()
export function readingDesk(s:ReadingState,io:ReaderIO) {
  let epoch=0
  const active=(e:number)=>e===epoch && io.allowed()
  function close() {
    s.article=undefined
    s.progress=undefined
    s.questions=[]
    s.index=0
    s.word=undefined
    s.missing=undefined
  }
  function suspend() {
    epoch++
    close()
    s.cards=[]
    s.recent=[]
    s.more=s.earlier=undefined
    s.busy=false
    s.error=undefined
  }
  async function perform(action:(check:()=>void)=>Promise<void>) {
    if(s.busy||!io.allowed())return
    const e=epoch
    const check=()=>{if(!active(e))throw {status:401}}
    s.busy=true
    s.error=undefined
    try {await action(check)}
    catch(reason) {
      if(!active(e))return
      const status=resultStatus(reason)
      s.error=status===401?'auth':status===403?'denied':status===404||status===410?'expired':
        status===409?'changed':status===429?'rate':'network'
      if(!['network','rate'].includes(s.error)) {
        close()
        s.cards=[]
        s.recent=[]
      }
    } finally { if(e===epoch)s.busy=false }
  }
  const get=async<T>(route:string)=>(await io.call<{data:T}>(route)).data
  async function list(level:Level,cursor?:string) {
    const response=await io.call<Page<Article>>(articles+'?pageSize=10&cefrLevel='+level+(cursor?'&cursor='+encodeURIComponent(cursor):''))
    const more=next(response,cursor)
    const cards=response.data.items.filter(item=>code(item)?.startsWith('lab.practice.workbook.')).map(a=>{
      requireMatch(pin(a) && a.cefrLevel===level && a.practiceRef.contentVersionId===a.contentVersionId && a.rightsStatus!=='REVOKED')
      return {title:a.title,articleId:a.articleId,contentVersionId:a.contentVersionId,cefrLevel:level}
    })
    return {cards,more}
  }
  async function recent(cursor?:string) {
    const response=await io.call<Page<LocalReadingHistoryItem>>(history+'?pageSize=5'+(cursor?'&cursor='+encodeURIComponent(cursor):''))
    const earlier=next(response,cursor)
    requireMatch(response.data.items.every(pin))
    return {recent:response.data.items,earlier}
  }
  function catalog(level=s.level) {
    return perform(async check=>{
      close()
      s.level=level
      s.cards=[]
      s.recent=[]
      s.more=s.earlier=undefined
      const [batch,previous]=await Promise.all([list(level),recent()])
      check()
      Object.assign(s,batch,previous)
    })
  }
  function moreCards() {
    if(!s.more)return
    return perform(async check=>{
      const batch=await list(s.level,s.more)
      check()
      requireMatch(!batch.cards.some(card=>s.cards.some(c=>same(card,c))))
      s.cards.push(...batch.cards)
      s.more=batch.more
    })
  }
  function earlier() {
    if(!s.earlier)return
    return perform(async check=>{
      const page=await recent(s.earlier)
      check()
      s.recent.push(...page.recent.filter(card=>!s.recent.some(c=>same(c,card))))
      s.earlier=page.earlier
    })
  }
  async function detail(card:Card) {
    const a=await get<Article>(articles+'/'+card.articleId)
    requireMatch(pin(card) && same(a,card) && code(a)?.startsWith('lab.practice.workbook.') && a.cefrLevel===card.cefrLevel
      && a.practiceRef.contentVersionId===a.contentVersionId && a.rightsStatus!=='REVOKED' && a.blocks.length>0
      && a.blocks.every((b,i)=>b.blockId==='block-'+(i+1) && b.blockIndex===i && b.text && b.translation))
    return a
  }
  async function save(a:Article,revision:number,index:number) {
    const body:LocalReadingUpdate={articleId:a.articleId,contentVersionId:a.contentVersionId,blockId:a.blocks[index].blockId,expectedRevision:revision}
    const {data}=await io.call<{data:LocalReadingPosition}>(progress,'PUT',body,unique())
    requireMatch(same(data,a) && data.revision===revision+1 && data.blockId===body.blockId)
    return data
  }
  function open(card:Card) {
    return perform(async check=>{
      close()
      const article=await detail(card)
      check()
      const [page,position]=await Promise.all([get<{items:Question[]}>('/reading/questions?articleId='+article.articleId+'&pageSize=20'),
        get<LocalReadingPosition>(progress+'?articleId='+article.articleId+'&contentVersionId='+article.contentVersionId)])
      check()
      requireMatch(same(position,article) && Number.isSafeInteger(position.revision) && position.revision>=0)
      const index=position.revision===0?0:article.blocks.findIndex(b=>b.blockId===position.blockId)
      requireMatch(index>=0 && page.items.length>=1 && page.items.length<=2)
      for(const q of page.items) {
        requireMatch(same(q,article) && q.practiceRef?.contentCode===code(article) && q.practiceRef.contentVersionId===article.contentVersionId
          && q.practiceRef.questionItemId===String(q.questionId) && q.stemText && q.options.length>=2)
      }
      const current=position.revision?position:await save(article,0,0)
      check()
      s.article=article
      s.index=index
      s.progress=current
      s.questions=page.items
    })
  }
  function move(index:number) {
    const a=s.article,position=s.progress
    if(!a || !position || !a.blocks[index] || s.index===index)return
    return perform(async check=>{
      const receipt=await save(a,position.revision,index)
      check()
      s.index=index
      s.word=undefined
      s.missing=undefined
      s.progress=receipt
    })
  }
  async function saved(id:string) {
    const data=await get<Entry[]>(library+'?itemType=VOCAB&itemId='+encodeURIComponent(id))
    requireMatch(Array.isArray(data) && data.length<=1 && data.every(row=>row.item.itemType==='VOCAB' && row.item.vocabId===id))
    return data[0] as Entry|undefined
  }
  function lookup(token:string) {
    const a=s.article
    if(!a)return
    return perform(async check=>{
      s.missing=undefined
      s.word=undefined
      let word:B3DictionaryEntry
      try {word=await get<B3DictionaryEntry>(articles+'/'+a.articleId+'/dictionary?tokenId='+encodeURIComponent(token))}
      catch(reason) {
        if(resultStatus(reason)!==404)throw reason
        check()
        await detail(a)
        check()
        s.missing=token
        return
      }
      check()
      const id=word.vocabularyId
      requireMatch(word.contentVersionId===a.contentVersionId && id && /^lv_[a-f0-9]{32}$/.test(id) && word.tokenId===token)
      const entry=await saved(id)
      check()
      s.word={...word,vocabularyId:id,entry}
    })
  }
  function toggle() {
    const word=s.word,article=s.article
    if(!word || !article)return
    return perform(async check=>{
      await detail(article)
      check()
      const prior=await saved(word.vocabularyId)
      check()
      requireMatch(prior?.entryId===word.entry?.entryId && prior?.collectionStatus===word.entry?.collectionStatus)
      if(prior) {
        await io.call(library+'/entries/'+prior.entryId,'DELETE',undefined,unique())
      } else {
        const body:LibraryEntryCreateRequest={itemType:'VOCAB',vocabularyId:word.vocabularyId,sourceType:'READING',collectionStatus:'NEW_WORD'}
        await io.call(library+'/entries','POST',body,unique())
      }
      check()
      const entry=await saved(word.vocabularyId)
      check()
      requireMatch(!!entry!==!!prior)
      word.entry=entry
    })
  }
  async function review(q:Question,check:()=>void) {
    const raw=await io.call<{data:{reportId:string}}>('/assessment/reports/'+q.report+'?include=review')
    check()
    requireMatch(raw.data.reportId===q.report)
    q.review=parsePracticeReview(raw,String(q.questionId)) ?? undefined
  }
  function answer(q:Question,option:string) {
    const a=s.article
    if(!a || !s.questions.includes(q) || q.report || !q.options.some(o=>o.optionCode===option))return
    return perform(async check=>{
      await detail(a)
      check()
      q.chosen=option
      q.submission??=unique()
      const request={contentCode:code(a),contentVersionId:a.contentVersionId,mode:'PRACTICE',itemIds:[q.questionId]}
      const session=await io.call<{data:{sessionId:string,stateVersion:number,status:string,mode:string,reportId?:string,
          pin:{pinStatus:string,contentCode:string,contentVersionId:number},items:{itemType:string,itemId:number,options:{optionId:string,label:string}[]}[]}}>
        (assessment,'POST',request,'reading-open-'+q.submission)
      check()
      const d=session.data, item=d.items[0]
      requireMatch(/^asess_[a-f0-9]{32}$/.test(d.sessionId) && d.mode==='PRACTICE' && d.pin.pinStatus==='PINNED' &&
        d.pin.contentCode===code(a) && d.pin.contentVersionId===a.contentVersionId && d.items.length===1 &&
        item.itemType==='READING' && String(item.itemId)===String(q.questionId) && item.options.length===q.options.length &&
        item.options.every(c=>q.options.some(o=>o.optionCode===c.optionId && o.label===c.label)))
      if(d.status==='ASSESSED' && d.reportId) {
        requireMatch(/^rpt_[a-f0-9]{32}$/.test(d.reportId))
        q.report=d.reportId
      } else {
        requireMatch(d.status==='IN_PROGRESS')
        const body=await workbookSubmission({id:q.questionId,type:'READING',session:d.sessionId,revision:d.stateVersion,stem:q.stemText,
          choices:item.options.map(c=>({id:c.optionId,label:c.label})),selected:item.options.findIndex(c=>c.optionId===option)})
        check()
        const {data}=await io.call<{data:{sessionId:string,reportId:string,itemCount:number}}>(assessment+'/'+d.sessionId+'/attempts',
          'POST',body,'reading-answer-'+d.sessionId)
        check()
        requireMatch(data.sessionId===d.sessionId && data.itemCount===1 && /^rpt_[a-f0-9]{32}$/.test(data.reportId))
        q.report=data.reportId
      }
      await review(q,check)
    })
  }
  return {catalog,moreCards,earlier,open,move,lookup,toggle,answer,suspend,
    reloadReview:(q:Question)=>q.report&&s.questions.includes(q)?perform(check=>review(q,check)):undefined}
}
