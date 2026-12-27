// L28. The two cursor list operations already have a canonical 200 response.
// Only their error declarations are additive. Validate the preceding document
// against CURRICULUM_SHA256 separately before reconstructing this projection.
export const CATALOG_PAGE_SHA256='2f84ab6678d55bb47e8753bb66d4c9559acc23fb09222325601771ff1606920e'
const routes=['/api/v1/public/content/catalog','/api/v1/content/learner/catalog']
const errors={'400':'ApiBadRequest','409':'ApiConflict'}

function responsesOf(doc,route) {
  const op=doc?.paths?.[route]?.get
  if(op?.['x-pagination']?.mode!=='cursor'||!op.responses?.['200'])return
  return op.responses
}
export function beforeCatalogErrors(current) {
  const original=structuredClone(current)
  for (const route of routes) {
    const responses=responsesOf(original,route)
    if(!responses)return
    for(const [status,name] of Object.entries(errors)) {
      const response=responses[status]
      if(response?.$ref!=='#/components/responses/'+name||Object.keys(response).length!==1)return
      delete responses[status]
    }
  }
  return original
}

export function applyCatalogErrors(document) {
  for (const route of routes) {
    const responses=responsesOf(document,route)
    if(!responses)return false
    for(const [status,name] of Object.entries(errors)) {
      if(Object.hasOwn(responses,status)||!document.components?.responses?.[name])return false
      responses[status]={$ref:'#/components/responses/'+name}
    }
  }
  return true
}
