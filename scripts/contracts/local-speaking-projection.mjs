// L48. The public projections, default routes, old commands and receipts stay unchanged.
import { isDeepStrictEqual } from 'node:util';
export const SPEAKING_SHA256='b158cc48e5085ea3143d1e340f000759e9373594eb8b04326a1f231ba83cbc72';
const types=['REPEAT','SHADOW'];
const suffix=' REPEAT and SHADOW accept exerciseIndex and reflection only. No audio, text, score or client time.';
const record=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const count={type:'integer',minimum:0};
const fields={
  LocalSkillState:{type:'array',maxItems:20,items:record({
    attemptId:{type:'string',pattern:'^skill_[0-9a-f]{32}$'},
    materialVersion:{type:'string',enum:['local-skills-v1']},
    completedAt:{type:'integer',minimum:1},
    activity:{type:'string',enum:types},
    exerciseIndex:{type:'integer',minimum:0,maximum:2},
    reflection:{type:'string',enum:['again','done']},
  })},
  LocalSkillProgress:record({repeat:count,shadow:count,again:count}),
};
function update(doc,remove) {
  const schemas=doc?.components?.schemas;
  const cmd=schemas?.LocalSkillCommand;
  const actions=cmd?.properties?.action?.enum;
  if(!Array.isArray(actions) || typeof cmd.description!=='string')return false;
  if(remove ? !isDeepStrictEqual(actions.slice(-2),types) || !cmd.description.endsWith(suffix)
    : types.some(a=>actions.includes(a)) || cmd.description.endsWith(suffix))return false;
  for(const [key,value] of Object.entries(fields)) {
    const schema=schemas[key];
    if(!schema?.properties || !Array.isArray(schema.required) || schema.required.includes('speaking'))return false;
    if(remove ? !isDeepStrictEqual(schema.properties.speaking,value) : Object.hasOwn(schema.properties,'speaking'))return false;
  }
  for(const [key,value] of Object.entries(fields)) {
    if(remove)delete schemas[key].properties.speaking;
    else schemas[key].properties.speaking=structuredClone(value);
  }
  if(remove) {
    actions.splice(-2);
    cmd.description=cmd.description.slice(0,-suffix.length);
  } else {
    actions.push(...types);
    cmd.description+=suffix;
  }
  return true;
}
export function beforeSpeaking(doc) {
  const prior=structuredClone(doc);
  if(update(prior,true))return prior;
}
export function applySpeaking(doc) { return update(doc,false); }
