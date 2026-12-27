import type { B10StudyReceipt } from '@englishflow/contracts'
/**
 * One question per Assessment session. A retry uses the original identities
 * and payload, while a deliberate repeat is an independent REVIEW attempt.
 * Never writes a Learning task, points, completion count or a local grade.
 */
export type StudyKind = 'word' | 'grammar' | 'reading'
export type StudyPhase = 'overview' | 'question' | 'feedback' | 'recap' | 'card' | 'reader' | 'pause' | 'uncertain'
export interface StudyTransport {
  read(path: string): Promise<unknown>
  write(path: string, payload: object, key: string): Promise<unknown>
  newKey(): string
  active(): boolean
  rememberIntent?(question: string, request: string | null):void
}
export interface StudyGuide { sentence:string; explanation:string; hint:string; reasons: Record<string,string>; variant?:StudyQuestion }
export interface StudyOption { key: string; text: string }
export interface StudyQuestion {
  code: string; version: number; item: number; stem: string; options: StudyOption[]; evidenceBlockId?:string; guide?:StudyGuide
}
export interface StudyText {
  id: number; code: string; version: number; title: string; level: string
  blocks: { text: string; translation: string; id?:string }[]
}
interface Grade { bucket: 'FULL' | 'ZERO'; option: string; attempt: string }
interface Operation { key: string; option: string; session?: string; revision?: number; repeat: boolean }
export interface AnswerState { retryKey?: string; selection: string; hint: boolean; pending?: Operation; result?: Grade; first?: Grade; error?: 'denied' | 'closed' | 'network' }
export interface StudyState {
  phase: StudyPhase; kind: StudyKind; index: number; focus: boolean; paragraph: number
  variant?:boolean; translate: boolean; large: boolean; gloss: boolean; answers: Record<string, AnswerState>
}
export interface StudyMaterial {
  word?: StudyText; reading?: StudyText; questions: Record<StudyKind, StudyQuestion[]>
}
export function freshStudy(): StudyState {
  return { phase:'overview', kind:'word', index:0, focus:false, paragraph:0, translate:false, large:false, gloss:false, answers:{} }
}

type Row = Record<string, unknown>
function record(v: unknown): Row {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Row : {}
}
function body(v: unknown): Row { const r=record(v); return record(r.data ?? r) }
function rows(v: unknown): Row[] { return Array.isArray(v) ? v.map(record) : [] }
function str(v: unknown): string { return typeof v === 'string' ? v.trim() : '' }
function positive(v: unknown): number {
  const n=Number(v)
  return Number.isSafeInteger(n) && n>0 ? n : 0
}
function parseQuestion(row: Row): StudyQuestion[] {
  const pin = record(row.practiceRef)
  const code = str(pin.contentCode)
  const version = positive(pin.contentVersionId)
  const item = positive(pin.questionItemId)
  const stem = str(row.stemText ?? row.promptText)
  const options = rows(row.options).map(o=>({key:str(o.optionCode),text:str(o.label)}))
  if (!code || !version || !item || !stem || version !== positive(row.contentVersionId) || options.length < 2
      || options.some(o=>!o.key || !o.text) || new Set(options.map(o=>o.key)).size !== options.length) return []
  return [{code,version,item,stem,options,evidenceBlockId:str(row.evidenceBlockId)||undefined}]
}
function parseArticle(row: Row): StudyText[] {
  const ref = record(row.practiceRef)
  const blocks = rows(row.blocks).map(b=>({ id:str(b.blockId),text:str(b.text),translation:str(b.translation) }))
  const id = positive(row.articleId)
  const code = str(ref.contentCode)
  const version = positive(ref.contentVersionId)
  if (!id || !code || version !== positive(row.contentVersionId) || !version || !blocks.length || blocks.some(b=>!b.text)) return []
  return [{id,code,version,blocks,title:str(row.title),level:str(row.cefrLevel)}]
}

export function classifyStudyFailure(error: unknown): 'denied' | 'closed' | 'network' {
  const status=Number(record(error).status ?? record(error).statusCode)
  if (status===401 || status===403) return 'denied'
  if ([400,404,409,410,422].includes(status)) return 'closed'
  return 'network'
}
export async function getStudyMaterial(io: StudyTransport): Promise<StudyMaterial> {
  const [articles,grammar] = await Promise.all([io.read('/reading/articles?limit=20'), io.read('/grammar/exercises?limit=20')])
  if (!io.active()) throw new Error('Identity changed')
  const texts=rows(body(articles).items).flatMap(parseArticle)
  // A first-word article has a headword block followed by a contextual example.
  const word=texts.find(t=>t.code.startsWith('first-word.') && t.blocks.length >= 2)
  const reading=texts.find(t=>!t.code.startsWith('first-word.') && !t.code.startsWith('coach.'))
  async function questions(t?: StudyText) {
    if (!t) return []
    const reply=await io.read('/reading/questions?limit=20&articleId='+t.id)
    return rows(body(reply).items).filter(row=>positive(row.articleId)===t.id).flatMap(parseQuestion)
      .filter(q=>q.code===t.code && q.version===t.version)
  }
  const [first,quiz]=await Promise.all([questions(word),questions(reading)])
  const exercises=rows(body(grammar).items).flatMap(parseQuestion)
  const unique = (list: StudyQuestion[]) => [...new Map(list.map(q=>[questionKey(q),q])).values()]
  const grammarList=unique(exercises).slice(0,3)
  // Optional, rights-filtered companion articles. A mismatched revision, item or
  // source sentence must never supply feedback for another exercise.
  function attachGuide(q:StudyQuestion) {
    const lesson=texts.find(t=>t.code==='coach.'+q.version+'.'+q.item && t.blocks[1]?.text===q.stem)
    if (!lesson || !lesson.blocks[0].translation) return
    const [sentence,clue,...traps]=lesson.blocks
    q.guide={sentence:sentence.text,explanation:sentence.translation,hint:clue.translation,
      reasons:Object.fromEntries(traps.map(b=>[b.text,b.translation]))}
    return lesson
  }
  // A reading question can have its own explanation and evidence. It stays
  // on the original passage. Grammar allows one graded parallel exercise.
  quiz.forEach(attachGuide)
  await Promise.all(grammarList.map(async q=>{
    const lesson=attachGuide(q)
    if (!lesson || !q.guide) return
    const [variant]=await questions(lesson).catch(()=>[])
    if (variant && variant.stem!==q.stem) {
      attachGuide(variant)
      q.guide.variant=variant
    }
  }))
  if (!io.active()) throw new Error('Identity changed')
  return { word,reading,questions:{word:first.slice(0,1),reading:unique(quiz),grammar:grammarList} }
}
export function questionKey(q: StudyQuestion): string { return [q.code,q.version,q.item].join('/') }
export function stateFor(state: StudyState, q: StudyQuestion): AnswerState {
  const key=questionKey(q)
  return state.answers[key] ?? (state.answers[key]={selection:'',hint:false})
}
export function resumeQuestion(state: StudyState, material: StudyMaterial, kind: StudyKind, index: number, repeat=false) {
  const q=material.questions[kind][index]
  if (!q) return
  state.variant=false
  const a=stateFor(state,q)
  if (repeat && !a.pending) {
    a.selection=''; a.hint=false; delete a.result; delete a.error
  }
  state.kind=kind
  state.index=index
  state.phase=a.result?'feedback':a.pending?'uncertain':'question'
}
export function studySummary(s: StudyState, questions: StudyQuestion[]) {
  const results = questions.map(q=>s.answers[questionKey(q)])
  return {
    answered: results.filter(a=>a?.first).length,
    correct: results.filter(a=>a?.first?.bucket==='FULL').length,
    learned: results.filter(a=>a?.result?.bucket==='FULL').length,
    next: results.findIndex(a=>!a?.first),
  }
}
const sending = new WeakSet<Operation>()
export async function sendStudyAnswer(io: StudyTransport, state: StudyState, q: StudyQuestion) {
  const answer=stateFor(state,q)
  if (answer.result || !io.active()) return
  if (!q.options.some(o=>o.key===answer.selection)) return
  if (!answer.pending) answer.pending={key:answer.retryKey??io.newKey(),option:answer.selection,repeat:!!answer.first}
  const cmd=answer.pending
  if (sending.has(cmd)) return
  sending.add(cmd)
  io.rememberIntent?.(questionKey(q),cmd.key)
  delete answer.error
  const current=()=>io.active() && answer.pending===cmd && !answer.result
  try {
    if (!cmd.session) {
      const opened=body(await io.write('/assessment/sessions',{
        contentCode:q.code,contentVersionId:q.version,mode:cmd.repeat?'REVIEW':'PRACTICE',itemIds:[q.item],
      },'open-'+cmd.key))
      if (!current()) return
      const item=rows(opened.items).find(i=>positive(i.itemId)===q.item)
      const option=item && rows(item.options).find(o=>o.optionId===cmd.option)
      if (!item || str(item.stem)!==q.stem || !option || str(option.label)!==q.options.find(o=>o.key===cmd.option)?.text
          || !str(opened.sessionId) || !positive(opened.stateVersion)) throw {status:409}
      cmd.session=str(opened.sessionId)
      cmd.revision=positive(opened.stateVersion)
    }
    const result=body(await io.write('/assessment/sessions/'+encodeURIComponent(cmd.session)+'/attempts',{
      expectedStateVersion:cmd.revision,submissionId:'sub_'+cmd.key,
      items:[{itemId:q.item,sequence:0,response:{responseType:'CHOICE',selectedOptionIds:[cmd.option]}}],
    },'answer-'+cmd.key))
    if (!current()) return
    if (!str(result.attemptId) || (result.scoreBucket!=='FULL' && result.scoreBucket!=='ZERO')) throw new Error('Unconfirmed result')
    answer.result={bucket:result.scoreBucket,attempt:str(result.attemptId),option:cmd.option}
    answer.first ??= answer.result
    delete answer.pending
    delete answer.retryKey
    io.rememberIntent?.(questionKey(q),null)
    state.phase='feedback'
  } catch(error) {
    if (!current()) return
    answer.error=classifyStudyFailure(error)
    state.phase='uncertain'
  } finally { sending.delete(cmd) }
}

/** A single owner's transient workspace. Keep the original responses in memory,
 * never in persistent client storage. Re-read content rights on every mount. */
let last: { owner: string; state: StudyState } | undefined
export function workspaceFor(owner: string): StudyState {
  if (!owner) return freshStudy()
  if (last?.owner !== owner) last = { owner, state: freshStudy() }
  return last.state
}
export function forgetWorkspace() { last = undefined; nextEntry = undefined }

export function readingPrefs(raw: unknown, text: StudyText) {
  const prefs = record(raw)
  const index=Number(prefs.paragraph)
  return {
    paragraph: Number.isInteger(index) && index >= 0 && index < text.blocks.length ? index : 0,
    translate:prefs.translate === true, large:prefs.large === true, gloss:prefs.gloss === true,
  }
}
export function restoreStudy(state: StudyState, material: StudyMaterial) {
  const questions=material.questions[state.kind]
  const q=state.variant ? questions[state.index]?.guide?.variant : questions[state.index]
  if (state.phase==='reader' && !material.reading) state.phase='overview'
  if (state.phase==='recap' && !questions.length) state.phase='overview'
  if (!['reader','recap','overview','card'].includes(state.phase)) {
    if (!q) state.phase='overview'
    else if(!state.variant) resumeQuestion(state,material,state.kind,state.index)
  }
}

export interface Phrase { phrase:string; meaning:string }
/** B9 list responses use data[] and meta, while older projections returned
 * data.items. Collect a single authorized snapshot or discard it on failure. */
export async function readCatalogPages(path:string,read:(path:string)=>Promise<unknown>,
    active:()=>boolean):Promise<unknown> {
  const cursors=new Set<string>()
  const codes=new Set<string>()
  const items:Row[]=[]
  let next=path
  for (;;) {
    if(!active())throw new Error('CATALOG_ACCOUNT_CHANGED')
    const raw=await read(next)
    if(!active())throw new Error('CATALOG_ACCOUNT_CHANGED')
    const page=record(raw)
    if(!Array.isArray(page.data)){
      const prior=record(page.data??page.result??page)
      const metadata=record(page.meta)
      if(!cursors.size&&!metadata.hasMore&&metadata.nextCursor==null&&!prior.hasMore&&prior.nextCursor==null
          &&!page.error&&[prior.items,prior.content,prior.cards].some(Array.isArray))return raw
      throw new Error('CATALOG_INVALID_PAGE')
    }
    const meta=record(page.meta)
    const count=typeof meta.pageSize==='number'?positive(meta.pageSize):0
    const cursor=meta.nextCursor
    if(count<1||count>100||page.data.length>count||typeof meta.hasMore!=='boolean'
        ||(meta.hasMore?(page.data.length!==count||typeof cursor!=='string'||!/^[A-Za-z0-9._:-]{8,512}$/.test(cursor))
          :cursor!=null))throw new Error('CATALOG_INVALID_PAGE')
    for (const value of page.data) {
      const card=record(value)
      const code=str(card.contentCode)
      if(!code||codes.has(code)||!str(card.title)||!str(card.contentType)||!str(card.contentLocale)
          ||!str(card.targetLevel)||card.availability!=='PUBLISHED'||!positive(card.contentVersionId))
        throw new Error('CATALOG_INVALID_CARD')
      codes.add(code)
      items.push(card)
    }
    if(!meta.hasMore)return {items}
    if(typeof cursor!=='string'||cursors.has(cursor)||cursors.size>=100)throw new Error('CATALOG_INVALID_CURSOR')
    cursors.add(cursor)
    next=path+(path.includes('?')?'&':'?')+'cursor='+encodeURIComponent(cursor)+
      (/[?&]pageSize=/.test(path)?'':'&pageSize=100')
  }
}
/** Companion vocabulary is supplied by Content. Never guess a translation from a question. */
export async function getStudyPhrases(io: StudyTransport, text: StudyText):Promise<Phrase[]> {
  const code=text.code+'.phrases'
  const catalog=body(await readCatalogPages('/content/learner/catalog',path=>io.read(path),()=>io.active()))
  if (!io.active() || !rows(catalog.items).some(item=>item.contentCode===code)) return []
  const detail=body(await io.read('/content/learner/'+encodeURIComponent(code)))
  const content=record(detail.content)
  if (!io.active() || record(detail.learnerAccess).available!==true || content.contentCode!==code || content.availability!=='PUBLISHED') return []
  return rows(content.items).flatMap(row=>{
    const [phrase,meaning]=str(row.displayText).split(' — ')
    return phrase && meaning ? [{phrase,meaning}] : []
  })
}

export type StudyEntryKind = StudyKind | 'card' | 'pending' | 'recap' | 'reading-recap'
let nextEntry: {owner:string;kind:StudyEntryKind} | undefined
export function requestStudyEntry(owner:string,kind:StudyEntryKind) {
  if (owner) nextEntry={owner,kind}
}
export function consumeStudyEntry(owner:string) {
  const intent=nextEntry
  nextEntry=undefined
  return intent?.owner===owner?intent.kind:undefined
}

/** The browser may retain only this index of opaque request ids. Neither the
 * selection nor the result, lesson text, auth token or draft is serialized. */
export function pendingIndex(value:unknown): Record<string,string> {
  const pairs=Object.entries(record(value)).filter(([key,id])=>
    /^[a-z][a-z0-9.:-]{0,127}\/\d+\/\d+$/.test(key) && typeof id==='string' && /^study-[a-zA-Z0-9-]{1,96}$/.test(id))
  return Object.fromEntries(pairs.map(([k,v])=>[k,String(v)]))
}
export function studyQuestions(material:StudyMaterial) {
  return Object.values(material.questions).flat().flatMap(q=>q.guide?.variant?[q,q.guide.variant]:[q])
}
function toGrade(r:B10StudyReceipt,q:StudyQuestion):Grade | undefined {
  if(r.contentCode!==q.code || Number(r.contentVersionId)!==q.version || Number(r.itemId)!==q.item
    || (r.scoreBucket!=='FULL' && r.scoreBucket!=='ZERO') || !r.attemptId
    || !q.options.some(o=>o.key===r.optionId))return
  return {bucket:r.scoreBucket,option:r.optionId,attempt:r.attemptId}
}
function receipts(raw:unknown):B10StudyReceipt[] {
  const data=body(raw)
  if(!Array.isArray(data.items))throw new Error('INVALID_STUDY_HISTORY')
  return data.items.filter((r):r is B10StudyReceipt=>!!r && typeof r==='object' && typeof r.first==='boolean' && typeof r.submissionId==='string')
}
export async function restoreReceipts(io:StudyTransport, s:StudyState, material:StudyMaterial, pending:Record<string,string>) {
  const records=receipts(await io.read('/assessment/study-rounds'))
  if(!io.active())return
  for(const q of studyQuestions(material)) {
    const answer=stateFor(s,q), key=questionKey(q)
    const matches=records.filter(r=>!!toGrade(r,q))
    const first=matches.find(r=>r.first)
    if(first)answer.first=toGrade(first,q)
    const intent=pending[key]??answer.pending?.key
    if(intent){
      // A lost response remains actionable until the learner has checked it.
      answer.pending??={key:intent,option:'',repeat:!!answer.first}
      delete answer.result
      continue
    }
    if(matches.length && !answer.pending && (!answer.selection || answer.result)) {
      answer.result=toGrade(matches[0],q)
      answer.selection=matches[0].optionId
    }
  }
}
export async function checkStudyReceipt(io:StudyTransport,s:StudyState,q:StudyQuestion) {
  const a=stateFor(s,q)
  const intent=a.pending
  if(!intent || !io.active())return
  try{
    const id='sub_'+intent.key
    const rows=receipts(await io.read('/assessment/study-rounds?submissionId='+encodeURIComponent(id)))
    if(!io.active() || a.pending!==intent)return
    const receipt=rows.find(r=>r.submissionId===id)
    if(receipt){
      const grade=toGrade(receipt,q)
      if(!grade)throw new Error('RECEIPT_PIN_CHANGED')
      a.result=grade
      if(receipt.first) a.first=grade
      a.selection=grade.option
      delete a.pending;delete a.error
      io.rememberIntent?.(questionKey(q),null)
      s.phase='feedback'
    }else if(intent.option){
      // The network failed before the server received this intent.
      await sendStudyAnswer(io,s,q)
    }else{
      // After a reload there is no answer on disk. A new selection keeps the
      // same idempotency key so a late first delivery cannot score twice.
      a.retryKey=intent.key
      delete a.pending;delete a.error
      a.selection=''
      s.phase='question'
    }
  }catch(error){
    if(io.active() && a.pending===intent) { a.error=classifyStudyFailure(error);s.phase='uncertain' }
  }
}

export function proofParagraph(text:StudyText,q:StudyQuestion) {
  if(q.code!==text.code || q.version!==text.version || !q.evidenceBlockId)return null
  const i=text.blocks.findIndex(b=>b.id===q.evidenceBlockId)
  return i<0?null:i
}
export function responseNote(q:StudyQuestion,answer:AnswerState) {
  const chosen=q.options.find(o=>o.key===answer.result?.option)?.text
  const guide=q.guide
  if(!chosen || !guide || !answer.result)return null
  return {
    chosen, sentence:guide.sentence,
    reason:answer.result.bucket==='ZERO' && Object.hasOwn(guide.reasons,chosen)
      ? [guide.reasons[chosen],guide.explanation].join(' ') : guide.explanation,
  }
}
