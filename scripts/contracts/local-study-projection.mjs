// L52–54. The predecessor and the new document are independently pinned.
// Reconstruction is restricted to the following exact paths, properties
// and projection slots. Older baselines and evidence are never re-recorded.
import { isDeepStrictEqual } from 'node:util'
export const STUDY_SHA256='7b2ca272e3df6b0e86d572db16d8c4c372eff6f6b8cfa3bb1ae2471c95faa01a'
export const STUDY_EXECUTION_SHA256='bbdc099c2526c4824cba50fc77e04959009e7ccce68d28109327f0b23f3a7f72'
export const studyOperations=Object.freeze(['listLocalItemRevisions','bindLocalCurriculumReading',
  'getLocalReadingProgress','updateLocalReadingProgress','listLocalReadingHistory',
  'searchLocalLexicon','readLocalLexiconRelease','changeLocalLexiconRelease'])
const additions=[
  ['admin-content','local-item-revisions','admin/content-commands/items/revisions',['GET']],
  ['admin-content','local-bind-reading','admin/content-commands/curriculum/bind-reading',['POST']],
  ['admin-content','local-lexicon','admin/content-commands/curriculum/lexicon',['GET','POST']],
  ['content-domain','local-lexicon','content/learner/lexicon/search',['GET']],
  ['learning-domain','local-reading-progress','learning/reading/local/progress',['GET','PUT']],
  ['learning-domain','local-reading-history','learning/reading/local/history',['GET']],
]
const models=['LocalItemRevision','LocalItemRevisions','LocalLexiconExample','LocalLexiconEntry',
  'LocalLexiconResults','LocalLexiconRelease','LocalLexiconCommand','LocalReadingUpdate','LocalReadingPosition',
  'LocalReadingHistoryItem','LocalReadingHistory']
const optional=[['LibraryEntryCreateRequest','vocabularyId'],['B3ReadingBlock','sentenceNotes'],
  ['B3DictionaryEntry','exampleTranslation'],['B3DictionaryEntry','vocabularyId'],
  ['LocalReviewConsent','srsAvailable'],['LocalReviewConsent','includeSrs'],['LocalReviewConsentCommand','includeSrs']]
const boundary='x-p1r-gateway-boundary'
const library='/api/v1/vocab/library'
const article='/api/v1/reading/articles/{articleId}'
function targets(policy,rule) {
  const plans=policy?.routeExecutions
  if(Array.isArray(plans))return plans.find(plan=>plan?.ruleId===rule)?.projections
}
export function priorStudyPolicy(policy) {
  const previous=structuredClone(policy)
  for(const [rule,name,path,methods] of additions){
    const list=targets(previous,rule)
    if(!Array.isArray(list))return
    const index=list.findIndex(row=>row?.projectionId===rule+'.'+name)
    if(index<0 || list[index].publicPathTemplate!=='/api/v1/'+path ||
      !isDeepStrictEqual(list[index].methods,methods))return
    list.splice(index,1)
  }
  return previous
}
function response(doc,path){
  return doc?.paths?.[path]?.get?.responses?.['200']?.content?.['application/json']?.schema?.allOf?.[1]?.properties
}
export function beforeStudy(doc) {
  const old=structuredClone(doc)
  const policy=priorStudyPolicy(old?.[boundary])
  if(!policy || !old?.components?.schemas || !old.paths)return
  old[boundary]=policy
  const ids=[]
  for(const [,,path,methods] of additions){
    const name='/api/v1/'+path
    if(!isDeepStrictEqual(Object.keys(old.paths[name]??{}).sort(),methods.map(m=>m.toLowerCase()).sort()))return
    for(const operation of Object.values(old.paths[name]))ids.push(operation?.operationId)
    delete old.paths[name]
  }
  if(!isDeepStrictEqual(ids.sort(),[...studyOperations].sort()))return
  const schemas=old.components.schemas
  for(const name of models){
    if(!schemas[name])return
    delete schemas[name]
  }
  for(const [model,prop] of optional){
    const object=schemas[model]
    if(!object?.properties?.[prop] || object.required?.includes(prop))return
    delete object.properties[prop]
  }
  if(!schemas.LibraryEntryCreateRequest.not)return
  delete schemas.LibraryEntryCreateRequest.not
  const params=old.paths[library]?.get?.parameters
  if(!Array.isArray(params)||params[0]?.name!=='itemId')return
  params.shift()
  for(const [path,name] of [[article,'B3ReadingArticle'],[article+'/dictionary','B3DictionaryEntry']]){
    const body=response(old,path)
    if(!isDeepStrictEqual(body?.data,{$ref:'#/components/schemas/'+name}))return
    body.data={type:'object',additionalProperties:true}
  }
  return old
}
export function applyStudy(prior,approved) {
  const old=beforeStudy(approved)
  if(!old||!isDeepStrictEqual(old,prior))return false
  for(const [rule,name,path] of additions){
    const bindings=targets(approved[boundary],rule)
    const i=bindings.findIndex(b=>b.projectionId===rule+'.'+name)
    targets(prior[boundary],rule).splice(i,0,structuredClone(bindings[i]))
    prior.paths['/api/v1/'+path]=structuredClone(approved.paths['/api/v1/'+path])
  }
  const target=prior.components.schemas, source=approved.components.schemas
  for(const key of models)target[key]=structuredClone(source[key])
  for(const [m,k] of optional)target[m].properties[k]=structuredClone(source[m].properties[k])
  target.LibraryEntryCreateRequest.not=structuredClone(source.LibraryEntryCreateRequest.not)
  prior.paths[library].get.parameters.unshift(structuredClone(approved.paths[library].get.parameters[0]))
  for(const path of [article,article+'/dictionary'])response(prior,path).data=structuredClone(response(approved,path).data)
  return true
}
