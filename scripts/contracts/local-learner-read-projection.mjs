// L45/L46. Strictly limited to optional read-side fields. In particular,
// neither the public content item nor any write request changes.
import { isDeepStrictEqual } from 'node:util';
export const LEARNER_READ_SHA256 = '71b3cc7379abe5079c057096b8a786dfafa4d0daadc562d4559f9d33fe011c9f';
const additions = {
  LocalOutlineShelf: {
    workbook:{type:'object',additionalProperties:false,required:['lesson','primaryQuestions'],properties:{
    lesson:{$ref:'#/components/schemas/B9LearnerContentProjection'},
    primaryQuestions: {
      type:'array', minItems:4, maxItems:5, uniqueItems:true,
      items:{
        type:'object',additionalProperties:false,required:['itemCode','questionItemId'],
        properties:{
          itemCode:{type:'string',pattern:'^lab[.]practice[.]workbook[.][a-z0-9._-]+[.]skill[.][1-5]$',maxLength:128},
          questionItemId:{type:'string',pattern:'^[1-9][0-9]{0,14}$'},
        },
      },
    },
    }},
  },
  M1016SupportTicket: {
    unreadReplies:{ type:'integer',minimum:0,maximum:200 },
    latestReplyId:{ type:'string',format:'uuid' },
  },
};
function update(doc, remove) {
  for (const [name,fields] of Object.entries(additions)) {
    const view=doc?.components?.schemas?.[name];
    if(!view?.properties || !Array.isArray(view.required))return false;
    for (const [key,value] of Object.entries(fields)) {
      if(view.required.includes(key))return false;
      if(remove ? !isDeepStrictEqual(view.properties[key],value) : Object.hasOwn(view.properties,key))return false;
    }
  }
  for (const [name,fields] of Object.entries(additions)) {
    const properties=doc.components.schemas[name].properties;
    if(remove)for(const key of Object.keys(fields))delete properties[key];
    else Object.assign(properties,structuredClone(fields));
  }
  return true;
}
export function beforeLearnerRead(doc) {
  const prior=structuredClone(doc);
  if(update(prior,true))return prior;
}
export function applyLearnerRead(doc) { return update(doc,false); }
