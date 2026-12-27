// L28 independent cursor verification for content fixtures and API acceptance.
import assert from 'node:assert/strict'

export async function catalogReadback(path,read,{legacy=false}={}) {
  const items=[],seen=new Set(),cursors=new Set()
  let next=path,pages=0
  do {
    const {data,meta}=await read(next)
    pages++
    if(legacy&&pages===1&&Array.isArray(data?.items)&&data.nextCursor==null&&!data.hasMore&&!meta?.hasMore&&meta?.nextCursor==null)
      return {items:data.items,pages}
    assert(Array.isArray(data)&&data.length<=100,'expected catalog data[]')
    assert(meta&&Number.isInteger(meta.pageSize)&&meta.pageSize>0&&meta.pageSize<=100&&data.length<=meta.pageSize)
    assert(typeof meta.hasMore==='boolean' && meta.hasMore===(meta.nextCursor!=null))
    for(const card of data){
      assert(typeof card.contentCode==='string'&&!seen.has(card.contentCode))
      seen.add(card.contentCode)
      items.push(card)
    }
    if(!meta.hasMore)break
    assert(data.length===meta.pageSize&&/^[A-Za-z0-9._:-]{8,512}$/.test(meta.nextCursor))
    assert(!cursors.has(meta.nextCursor)&&pages<200)
    cursors.add(meta.nextCursor)
    next=path+(path.includes('?')?'&':'?')+'cursor='+encodeURIComponent(meta.nextCursor)
  }while(true)
  return {items,pages}
}

export const localCatalog=(client,path)=>catalogReadback(path,url=>client.readPage(url))
