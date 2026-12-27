import type { ContentItemRow, ItemKind } from '../api/content-items'
import type { LocalItemRevision } from '@englishflow/contracts'

export const itemKinds=['QUESTION','EXERCISE','EXAMPLE','GRAMMAR_POINT','PASSAGE','DICTATION','SHADOWING'] as const
export const formats=['CHOICE','FILL_BLANK','CORRECTION','TRANSFORM','REORDER'] as const
export const levels=['A1','A2','B1','B2','C1','C2'] as const
export type Kind=typeof itemKinds[number]
export type Format=typeof formats[number]
type Fields=Record<string,unknown>
type Version=Pick<ContentItemRow,'kind'|'stem'|'fields'>
const scalar=['skill','authoringId','explanation','explanationEn','translation','rule','commonError','example',
  'counterExample','mediaAssetId','promptText','passageId','evidenceBlockId'] as const
const lists=['tags','variantIds','options','acceptedAnswers','wordBank','paragraphs','translations'] as const
export const known=new Set<string>([...scalar,...lists,'questionType','answerIndex','difficulty','cefr','variantVersions','passageVersion'])
const present=(s:unknown):s is string=>typeof s==='string' && !!s.trim()
const text=(value:unknown)=>typeof value==='string'?value:''
const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every(s=>typeof s==='string')
const safeId=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/
const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim()
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const duplicate=(items:string[])=>new Set(items.map(normalized)).size!==items.length
export const isQuestion=(kind:ItemKind)=>kind==='QUESTION'||kind==='EXERCISE'
const isFormat=(value:unknown):value is Format=>formats.some(id=>id===value)
export type ItemDraft={
  kind:Kind
  stem:string
  questionType:Format
  answerIndex:number
  difficulty:number|null
  cefr:string
} & Record<typeof scalar[number],string> & Record<typeof lists[number],string[]>

export function draftFor(item?:Version,kind:Kind='QUESTION'):ItemDraft {
  const fields=item?.fields??{}
  const stringFields=Object.fromEntries(scalar.map(k=>[k,text(fields[k])])) as Record<typeof scalar[number],string>
  const many=Object.fromEntries(lists.map(k=>{
    const value=fields[k]
    return [k,strings(value)?[...value]:k==='options'?['','']:[]]
  })) as Record<typeof lists[number],string[]>
  return {...stringFields,...many,kind:item?.kind as Kind??kind,stem:item?.stem??'',
    questionType:isFormat(fields.questionType)?fields.questionType:'CHOICE',
    answerIndex:typeof fields.answerIndex==='number'?fields.answerIndex:-1,
    difficulty:typeof fields.difficulty==='number'?fields.difficulty:null,
    cefr:text(fields.cefr)}
}

export function unsupportedFields(item:Version) {
  const f=item.fields
  return !itemKinds.some(k=>k===item.kind) || scalar.some(k=>k in f&&typeof f[k]!=='string')
    || lists.some(k=>k in f&&!strings(f[k])) || ('questionType' in f&&!isFormat(f.questionType))
    || ('difficulty' in f&&!Number.isSafeInteger(f.difficulty)) || ('answerIndex' in f&&!Number.isSafeInteger(f.answerIndex))
    || ('cefr' in f&&!levels.some(k=>k===f.cefr))
}

export function allowedVariants(draft:ItemDraft, rows:readonly ContentItemRow[], self?:string) {
  return rows.filter(row=>row.itemId!==self && row.availability!=='ARCHIVED' && row.kind===draft.kind
    && text(row.fields.cefr)===draft.cefr && !!draft.skill.trim() && text(row.fields.skill)===draft.skill.trim()
    && (row.fields.questionType??'CHOICE')===draft.questionType &&
    (row.fields.difficulty??null)===draft.difficulty && normalized(row.stem)!==normalized(draft.stem))
}

export function variantCode(row:ContentItemRow) {
  return row.itemId
}
export function selectPassage(draft:ItemDraft,passage?:ContentItemRow) {
  draft.passageId=passage?.itemId??''
  draft.evidenceBlockId=''
}
export function evidenceBlocks(draft:ItemDraft,rows:readonly ContentItemRow[]) {
  const blocks=rows.find(row=>row.itemId===draft.passageId && row.kind==='PASSAGE'
    && row.availability!=='ARCHIVED')?.fields.paragraphs
  return strings(blocks)?blocks:[]
}
export function setFormat(draft:ItemDraft,type:Format) {
  if(type===draft.questionType)return
  draft.questionType=type
  draft.variantIds=[]
}
export function removeOption(draft:ItemDraft,index:number) {
  if(index<0||index>=draft.options.length||draft.options.length<=2)return
  draft.options.splice(index,1)
  if(draft.answerIndex===index)draft.answerIndex=-1
  else if(draft.answerIndex>index)draft.answerIndex--
}

export function issue(draft:ItemDraft,rows:readonly ContentItemRow[]=[],origin?:ContentItemRow) {
  const d=draft
  if(origin && (origin.kind!==d.kind || unsupportedFields(origin)))return 'legacy'
  if(!present(d.stem)||d.stem.length>2048)return 'needStem'
  if(d.cefr&&!levels.some(l=>l===d.cefr))return 'invalidLevel'
  if(d.difficulty!==null && (!Number.isInteger(d.difficulty)||d.difficulty<1||d.difficulty>5))return 'invalidDifficulty'
  if(d.authoringId&&!safeId.test(d.authoringId))return 'invalidCode'
  if(d.authoringId && d.authoringId!==origin?.fields.authoringId && rows.some(r=>r.fields.authoringId===d.authoringId))return 'duplicateCode'
  if(d.tags.length>20 || d.tags.some(s=>!present(s)||s.length>80) || duplicate(d.tags))return 'badTags'
  if(isQuestion(d.kind)) {
    if(d.questionType==='CHOICE'){
      if(d.options.length<2||d.options.length>8||d.options.some(s=>!present(s)||s.length>1024)||duplicate(d.options))return 'badOptions'
      if(!Number.isInteger(d.answerIndex)||d.answerIndex<0||d.answerIndex>=d.options.length)return 'needAnswer'
    }else if(d.questionType==='REORDER'){
      if(d.wordBank.length<2||d.wordBank.length>30||d.wordBank.some(s=>!present(s)))return 'needOrder'
    }else if(!d.acceptedAnswers.length||d.acceptedAnswers.some(s=>!present(s))||duplicate(d.acceptedAnswers))return 'needAccepted'
    if(d.variantIds.length>20||duplicate(d.variantIds)||d.variantIds.some(id=>!safeId.test(id)||id===d.authoringId||id===origin?.itemId))return 'badVariant'
    if(d.variantIds.length){
      const candidates=allowedVariants(d,rows,origin?.itemId)
      const initial=origin?draftFor(origin):undefined
      const changed=!initial||['skill','cefr','difficulty','questionType','authoringId'].some(k=>initial[k as keyof ItemDraft]!==d[k as keyof ItemDraft])
      if(d.variantIds.some(id=>{
        const linked=rows.filter(row=>variantCode(row)===id)
        return linked.length>0 ? linked.length!==1 || !candidates.includes(linked[0]) : changed||!initial?.variantIds.includes(id)
      }))return 'badVariant'
    }
    if(d.passageId || d.evidenceBlockId){
      const blocks=evidenceBlocks(d,rows)
      const index=Number(d.evidenceBlockId.replace(/^block-/,''))
      const unchanged=origin && origin.fields.passageId===d.passageId && origin.fields.evidenceBlockId===d.evidenceBlockId
      if(!safeId.test(d.passageId)||!/^block-[1-9]\d*$/.test(d.evidenceBlockId)||(!blocks[index-1]&&!unchanged))return 'badEvidence'
    }
  } else if(d.kind==='PASSAGE') {
    if(!d.paragraphs.length||d.paragraphs.length>100||d.paragraphs.some(p=>!present(p)||p.length>4096)
        ||d.translations.length!==d.paragraphs.length||d.translations.some(p=>!present(p)||p.length>4096))return 'needParagraphs'
  } else if(d.kind==='GRAMMAR_POINT'&&!present(d.rule))return 'needRule'
  else if(d.kind==='EXAMPLE'&&!present(d.translation))return 'needTranslation'
  else if(d.kind==='DICTATION'&&(!d.acceptedAnswers.length||d.acceptedAnswers.some(s=>!present(s))))return 'needAccepted'
  else if(d.kind==='SHADOWING'&&!present(d.promptText))return 'needPrompt'
  if((d.kind==='DICTATION'||d.kind==='SHADOWING')&&!safeId.test(d.mediaAssetId))return 'needMedia'
  return undefined
}

// Patch only controls the editor actually changed. Preserve opaque extensions,
// ordering and omitted legacy defaults. No field is inferred from a label.
export function editedFields(draft:ItemDraft,original?:Version,rows:readonly ContentItemRow[]=[]):Fields {
  const baseline=draftFor(original,draft.kind)
  const result={...original?.fields}
  const write=(key:keyof ItemDraft,force=false)=>{
    const value=draft[key]
    if(!force&&equal(value,baseline[key]))return
    if(value===null||value===''||Array.isArray(value)&&!value.length)delete result[key]
    else result[key]=typeof value==='string'?value.trim():Array.isArray(value)?value.map(s=>s.trim()):value
  }
  for(const k of ['cefr','difficulty','tags','skill','authoringId','explanation','explanationEn'] as const)write(k)
  if(isQuestion(draft.kind)){
    const changed=draft.questionType!==baseline.questionType
    write('questionType',!original||changed)
    if(changed)for(const k of ['options','answerIndex','acceptedAnswers','wordBank'])delete result[k]
    if(draft.questionType==='CHOICE'){write('options',changed);write('answerIndex',changed)}
    else if(draft.questionType==='REORDER')write('wordBank',changed)
    else write('acceptedAnswers',changed)
    write('variantIds');write('passageId');write('evidenceBlockId')
    if(!equal(draft.variantIds,baseline.variantIds)){
      if(draft.variantIds.length){
        result.variantVersions=draft.variantIds.map(id=>{
          const target=rows.find(r=>r.itemId===id)
          if(!target)throw new Error('ITEM_VARIANT_UNAVAILABLE')
          return target.stateVersion
        })
      } else delete result.variantVersions
    }
    if(draft.passageId!==baseline.passageId || draft.evidenceBlockId!==baseline.evidenceBlockId){
      if(draft.passageId){
        const target=rows.find(r=>r.kind==='PASSAGE'&&r.itemId===draft.passageId)
        if(!target)throw new Error('ITEM_PASSAGE_UNAVAILABLE')
        result.passageVersion=target.stateVersion
      } else delete result.passageVersion
    }
  }else if(draft.kind==='PASSAGE'){write('paragraphs');write('translations')}
  else if(draft.kind==='EXAMPLE')write('translation')
  else if(draft.kind==='GRAMMAR_POINT')for(const k of ['rule','commonError','example','counterExample'] as const)write(k)
  else if(draft.kind==='DICTATION'){write('mediaAssetId');write('acceptedAnswers')}
  else if(draft.kind==='SHADOWING'){write('mediaAssetId');write('promptText')}
  return result
}

export function restoreRevision(current:ContentItemRow,version:LocalItemRevision) {
  if(current.kind!==version.kind||version.withheld||unsupportedFields(version)||version.stateVersion>=current.stateVersion
    || current.availability==='IN_REVIEW'||current.availability==='ARCHIVED')throw new Error('ITEM_REVISION_NOT_RESTORABLE')
  const unknown=Object.fromEntries(Object.entries(current.fields).filter(([name])=>!known.has(name)))
  return {...current,stem:version.stem,fields:{...unknown,...version.fields}}
}

export function trial(draft:ItemDraft,answer:string|number|number[]) {
  if(!isQuestion(draft.kind))return null
  if(draft.questionType==='CHOICE')return typeof answer==='number'&&answer===draft.answerIndex
  if(draft.questionType==='REORDER')return Array.isArray(answer)&&answer.length===draft.wordBank.length
    &&new Set(answer).size===answer.length&&answer.every((index,n)=>draft.wordBank[index]===draft.wordBank[n])
  return typeof answer==='string'&&draft.acceptedAnswers.some(s=>normalized(s)===normalized(answer))
}
