// L53/L55: a fixed, reversible set of additions to the program document.
// Both document digests and both finite routing tables are checked by callers.
import {isDeepStrictEqual} from 'node:util'
export const PRACTICE_SHA256='a48415f5317de318adbc5f2c6a8ff51310ff69ed4f580ecec614e17c2a6d40de'
export const PRACTICE_EXECUTION_SHA256='a1f3ceb1904159a0f03b7c50675d834cc8c6408b8708484268f91a47f4c6cb03'
const routes=[
  ['/api/v1/assessment/local-grammar',['getLocalGrammarState','applyLocalGrammarCommand'],'assessment-domain.local-grammar'],
  ['/api/v1/media/local-skill-audio/{clipId}',['getLocalSkillAudio'],'media-domain.local-skill-audio'],
  ['/api/v1/assessment/study-rounds/workbook-resume',['readLocalWorkbookResume'],'assessment-domain.workbook-resume'],
  ['/internal/v1/content/local-grammar-materials/{version}',['getLocalGrammarMaterials']],
  ['/internal/v1/content/learner/local-skill-audio/{clipId}',['authorizeLocalSkillAudio']],
]
export const practicePublic=routes.filter(row=>row[2]).flatMap(row=>row[1])
export const practiceInternal=routes.filter(row=>!row[2]).flatMap(row=>row[1])
const additions=[
  'LocalGrammarOption','LocalGrammarExercise','LocalGrammarRule','LocalGrammarMaterialTopic','LocalGrammarMaterials',
  'LocalGrammarFeedback','LocalGrammarTopic','LocalGrammarCurrent','LocalGrammarState','LocalGrammarAnswer',
  'LocalGrammarCommand','LocalGrammarReceipt','LocalSkillAudioGrant','LocalSkillAudio','LocalPracticeLesson',
  'LocalPracticeSegment','LocalPracticeCourse','LocalPracticeWriting','LocalPracticeSource','LocalPracticeBookmark',
  'LocalSoundProgress','LocalWritingDraft','LocalPracticeResult','LocalPracticeState','LocalWorkbookResume',
]
const args=['courseCode','courseVersion','positionMs','ratePct','favorite','pairId','side','phonemeId',
  'promptId','promptPin','draftText','savePrivateDraft']
const commands=['LISTEN_SAVE','COURSE_DICTATION','SOUND_ANSWER','WRITE_DRAFT','WRITE_CLEAR','WRITE_REVIEW']
const parameterPaths=['/api/v1/assessment/local-skills','/internal/v1/content/local-skill-materials/{version}']
const root='x-p1r-gateway-boundary'
function projections(policy,key){
  if(!Array.isArray(policy?.routeExecutions))return
  return policy.routeExecutions.find(p=>p?.ruleId===key.split('.')[0])?.projections
}
export function priorPracticePolicy(current){
  const policy=structuredClone(current)
  for(const [path,ids,key] of routes){
    if(!key)continue
    const list=projections(policy,key)
    if(!Array.isArray(list))return
    const index=list.findIndex(p=>p?.projectionId===key)
    if(index<0||list[index].publicPathTemplate!==path||
      !isDeepStrictEqual(list[index].methods,ids.length===1?['GET']:['GET','POST']))return
    list.splice(index,1)
  }
  return policy
}
export function beforePractice(doc){
  const old=structuredClone(doc)
  const policy=priorPracticePolicy(old?.[root])
  if(!policy||!old.paths||!old.components?.schemas)return
  old[root]=policy
  for(const [path,ids] of routes){
    if(!isDeepStrictEqual(Object.values(old.paths[path]??{}).map(op=>op?.operationId).sort(),[...ids].sort()))return
    delete old.paths[path]
  }
  for(const path of parameterPaths){
    const params=old.paths[path]?.get?.parameters
    if(!Array.isArray(params)||params.at(-1)?.name!=='courseCode')return
    params.pop()
    const include=params.find(p=>p?.name==='include')?.schema?.enum
    if(!Array.isArray(include)||include.pop()!=='practice')return
  }
  const schemas=old.components.schemas
  for(const name of additions){
    if(!schemas[name])return
    delete schemas[name]
  }
  for(const name of ['LocalSkillState','LocalSkillMaterials']){
    if(!schemas[name]?.properties?.practice||schemas[name].required?.includes('practice'))return
    delete schemas[name].properties.practice
  }
  const cmd=schemas.LocalSkillCommand
  if(!isDeepStrictEqual(cmd?.['x-sensitive-fields'],['text','draftText'])||
    !Array.isArray(cmd.properties?.action?.enum)||!isDeepStrictEqual(cmd.properties.action.enum.slice(-commands.length),commands))return
  cmd['x-sensitive-fields'].pop()
  cmd.properties.action.enum.splice(-commands.length)
  if(typeof cmd.description!=='string'||!cmd.description.includes(' for speaking. LISTEN_SAVE '))return
  cmd.description=cmd.description.split(' for speaking. LISTEN_SAVE ')[0]+'.'
  for(const key of args){
    if(!cmd.properties[key]||cmd.required?.includes(key))return
    delete cmd.properties[key]
  }
  return old
}
export function applyPractice(previous,current){
  if(!previous||!isDeepStrictEqual(beforePractice(current),previous))return false
  for(const [path,,key] of routes){
    previous.paths[path]=structuredClone(current.paths[path])
    if(!key)continue
    const list=projections(current[root],key)
    const at=list.findIndex(row=>row.projectionId===key)
    projections(previous[root],key).splice(at,0,structuredClone(list[at]))
  }
  for(const path of parameterPaths)previous.paths[path].get.parameters=structuredClone(current.paths[path].get.parameters)
  for(const key of [...additions,'LocalSkillState','LocalSkillCommand','LocalSkillMaterials']){
    previous.components.schemas[key]=structuredClone(current.components.schemas[key])
  }
  return true
}
