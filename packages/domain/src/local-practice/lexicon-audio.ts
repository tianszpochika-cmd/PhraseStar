import {skillAudio} from './skill-audio'
import type {Word} from '../local-lexicon'

export type Playback = {status:'idle'|'loading'|'speaking'|'spoken'|'denied'|'unavailable'|'audioFailure'}
/** A response for an earlier selection must never play on a different word or account. */
export function lexiconAudio(state:Playback,get:(path:string)=>Promise<unknown>,visible:()=>Word|undefined) {
  let request:AbortController|undefined,player:HTMLAudioElement|undefined,url:string|undefined
  function release(){
    request?.abort()
    request=undefined
    if(player){player.onended=player.onerror=null;player.pause();player.removeAttribute('src');player=undefined}
    if(url)URL.revokeObjectURL(url)
    url=undefined
  }
  function stop(){release();state.status='idle'}
  async function play(){
    const item=visible()
    if(!item)return
    stop()
    const call=new AbortController()
    request=call
    const current=()=>request===call&&visible()?.vocabularyId===item.vocabularyId
    function finish(status:Playback['status']){
      if(!current())return
      release()
      state.status=status
    }
    state.status='loading'
    try {
      const clip=await skillAudio('WORD',item.vocabularyId,item.word,get,call.signal)
      if(!current())return
      url=URL.createObjectURL(clip)
      player=new Audio(url)
      player.onended=()=>finish('spoken')
      player.onerror=()=>finish('audioFailure')
      await player.play()
      if(current())state.status='speaking'
    }catch(error){
      const code=typeof error==='object'&&error!==null&&'status' in error?error.status:0
      finish(code===401||code===403?'denied':code===404||code===410?'unavailable':'audioFailure')
    }
  }
  return {stop,play}
}
