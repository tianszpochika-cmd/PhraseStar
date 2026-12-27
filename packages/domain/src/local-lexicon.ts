import type {LocalLexiconEntry} from '../../contracts/generated/openapi'
export const levels=['A1','A2','B1','B2','C1','C2'] as const
export type Word=LocalLexiconEntry
type Raw=Record<string,unknown>
type Mode='search'|'notebook'
type Failure='unavailable'|'denied'|'changed'|'network'|'invalid'
type Write={id:string;path:string;method:'POST'|'DELETE';key:string;payload?:Record<string,string>}
export type Transport=(path:string,command?:Write)=>Promise<unknown>
export type Dictionary={
  mode:Mode; search:string; level:string; busy:boolean; total:number; items:readonly Word[]
  current?:Word; revealed:boolean; failure?:Failure; saved?:number; status?:string
  errorSaving?:boolean; page:number; more:boolean; cursor?:string; revision?:number
}
export const dictionary=():Dictionary=>({mode:'search',search:'',level:'',busy:false,total:0,items:[],page:0,more:false,revealed:false})
const entry='/content/learner/lexicon/search'
const library='/vocab/library'
const ok=(v:unknown):v is Raw=>!!v&&typeof v==='object'&&!Array.isArray(v)
function ensure(value:unknown):asserts value { if(!value)throw new Error('Invalid local vocabulary response') }
const text=(value:unknown)=>typeof value==='string'&&value.length>0&&value.length<=450
const validId=(value:unknown):value is string=>typeof value==='string'&&/^lv_[0-9a-f]{32}$/.test(value)
export function word(value:unknown):Word {
  ensure(ok(value)&&validId(value.vocabularyId)&&text(value.word)&&text(value.meaningCn)&&text(value.partOfSpeech))
  ensure(levels.some(l=>l===value.level)&&(value.definitionEn===undefined||text(value.definitionEn)))
  ensure(Array.isArray(value.examples)&&value.examples.length===2&&value.examples.every(e=>ok(e)&&text(e.cn)&&text(e.en)))
  ensure(Array.isArray(value.collocations)&&value.collocations.every(p=>ok(p)&&text(p.meaningCn)&&text(p.text)))
  for(const field of ['forms','synonyms','derivations','confusables']){
    const values=value[field]
    ensure(Array.isArray(values)&&values.length<=16&&values.every(text))
  }
  return value as Word
}
function rows(reply:unknown) {
  ensure(ok(reply)&&Array.isArray(reply.data))
  return reply.data.map(r=>{
    ensure(ok(r)&&ok(r.item)&&r.item.itemType==='VOCAB'&&typeof r.item.vocabId==='string'
      &&['NEW_WORD','SAVED','MASTERED'].includes(String(r.collectionStatus))
      &&Number.isSafeInteger(Number(r.entryId))&&Number(r.entryId)>0)
    return {entryId:Number(r.entryId),id:r.item.vocabId,status:String(r.collectionStatus)}
  })
}
function error(reason:unknown):Failure{
  const code=ok(reason)?reason.status:null
  return code===401||code===403?'denied':code===404||code===410?'unavailable'
    :code===409?'changed':code===400||code===422?'invalid':'network'
}

export function bindDictionary(state:Dictionary,send:Transport,alive:()=>boolean) {
  let pending:Write|undefined
  let epoch=0
  let next:string|undefined
  let cursors:(string|undefined)[]=[undefined]
  let filter={level:'',query:''}
  async function execute(task:(current:()=>boolean)=>Promise<void>){
    if(!alive()||state.busy)return
    const ticket=++epoch, current=()=>alive()&&epoch===ticket
    state.busy=true
    state.failure=undefined
    try{await task(current)}
    catch(e){
      if(current()){
        state.failure=error(e)
        if(state.failure==='denied'||state.failure==='unavailable'){
          state.current=undefined;state.items=[];state.saved=undefined;pending=undefined
        }
        if(state.failure!=='network')pending=undefined
        state.errorSaving=!!pending
      }
    }finally{if(current())state.busy=false}
  }
  const lookup=async (id:string)=>{
    const r=await send(entry+'?vocabularyId='+id)
    ensure(ok(r)&&ok(r.data)&&Array.isArray(r.data.items)&&r.data.items.length===1)
    const value=word(r.data.items[0])
    ensure(value.vocabularyId===id)
    return value
  }
  async function bookmark(id:string) {
    const result=rows(await send(library+'?itemType=VOCAB&itemId='+id))
    ensure(result.length<=1&&result.every(row=>row.id===id))
    return result[0]
  }
  async function page(index=0,mode:Mode=state.mode){
    if(state.busy||pending||index<0||index>cursors.length)return
    await execute(async current=>{
      if(index===0) {
        filter={level:state.level,query:state.search.trim()}
        cursors=[undefined]
        state.revision=undefined
      }
      if(index===cursors.length&&next)cursors.push(next)
      const cursor=cursors[index]
      state.current=undefined;state.saved=undefined;state.items=[];state.more=false;state.mode=mode
      let path:string
      if(mode==='search'){
        if(!/^[a-zA-Z -]{0,128}$/.test(filter.query))throw {status:400}
        path=entry+'?pageSize=15&q='+encodeURIComponent(filter.query)
          +(filter.level?'&level='+encodeURIComponent(filter.level):'')
          +(index?'&revision='+state.revision:'')
      }else path=library+'?itemType=VOCAB&collectionStatus=NEW_WORD&pageSize=8'
      const r=await send(path+(cursor?'&cursor='+encodeURIComponent(cursor):''))
      if(!current())return
      ensure(ok(r)&&ok(r.meta)&&typeof r.meta.hasMore==='boolean'&&(!r.meta.hasMore||text(r.meta.nextCursor)))
      const details=r.data
      if(mode==='search'){
        ensure(ok(details)&&Number.isSafeInteger(details.total)&&Number.isSafeInteger(details.revision)&&Array.isArray(details.items))
        state.items=details.items.map(word)
        state.revision=Number(details.revision)
        state.total=Number(details.total)
      }else{
        const saved=rows(r).filter(item=>validId(item.id))
        const values:Word[]=[]
        // Bound fan-out. Do not treat a denied, withdrawn or missing item as an empty notebook.
        for(const item of saved){values.push(await lookup(item.id));if(!current())return}
        state.items=values
      }
      next=r.meta.hasMore?String(r.meta.nextCursor):undefined
      state.page=index
      state.more=!!next
    })
  }
  async function open(value:Word){
    if(pending)return
    await execute(async current=>{
      const [fresh,record]=await Promise.all([lookup(value.vocabularyId),bookmark(value.vocabularyId)])
      if(!current())return
      state.current=fresh
      state.saved=record?.entryId
      state.status=record?.status
      state.revealed=state.mode==='search'
    })
  }
  async function save(){
    if(!state.current||state.busy||state.status==='MASTERED')return
    const id=state.current.vocabularyId
    if(!pending){
      const path=library+'/entries'
      pending=state.saved?{path:path+'/'+state.saved,key:crypto.randomUUID(),id,method:'DELETE'}
        :{path,key:crypto.randomUUID(),id,method:'POST',payload:{itemType:'VOCAB',sourceType:'DICTIONARY',
          vocabularyId:id,collectionStatus:'NEW_WORD'}}
    }
    const cmd=pending
    await execute(async current=>{
      ensure(cmd.id===state.current?.vocabularyId)
      await send(cmd.path,cmd)
      if(!current())return
      const record=await bookmark(id)
      if(!current())return
      ensure(cmd.method==='POST'?record?.status==='NEW_WORD':record===undefined)
      state.saved=record?.entryId
      state.status=record?.status
      state.errorSaving=false
      if(!record&&state.mode==='notebook')state.items=state.items.filter(row=>row.vocabularyId!==id)
      pending=undefined
    })
  }
  function close(){
    if(state.busy||pending)return
    state.current=undefined;state.failure=undefined;state.revealed=false
  }
  return {page,open,close,save,retry:()=>pending?save():page(),dispose(){epoch++;pending=undefined}}
}
