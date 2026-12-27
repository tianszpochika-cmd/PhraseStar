// The editable chapter structure is an optional extension, never an implicit
// rewrite of an already approved 90-lesson edition.
import {isDeepStrictEqual} from 'node:util'
export const PROGRAM_SHA256='eb47f90da94e712b916d70928962f16938df538961bafd9806eec0decf05a62b'
const models=['LocalProgramSource','LocalProgramLesson','LocalProgramChapter','LocalProgramCourse','LocalOutlineProgram']
const fields={
  LocalOutlineCommand:['program'],LocalOutlineWorkspace:['program','programSources'],
  LocalOutlineShelf:['program'],LocalOutlineReceipt:['programDigest'],LocalOutlineVersion:['programDigest'],
}
export function beforeProgram(doc){
  const old=structuredClone(doc)
  const schemas=old?.components?.schemas
  if(!schemas)return
  for(const key of models){
    if(!schemas[key] || schemas[key].additionalProperties!==false)return
    delete schemas[key]
  }
  for(const [model,keys] of Object.entries(fields)){
    for(const key of keys){
      if(!schemas[model]?.properties?.[key] || schemas[model].required?.includes(key))return
      delete schemas[model].properties[key]
    }
  }
  return old
}
export function applyProgram(previous,current){
  if(!previous || !isDeepStrictEqual(beforeProgram(current),previous))return false
  const source=current.components.schemas,prior=previous.components.schemas
  for(const name of models)prior[name]=structuredClone(source[name])
  for(const [model,keys] of Object.entries(fields)) {
    for(const key of keys)prior[model].properties[key]=structuredClone(source[model].properties[key])
  }
  return true
}
