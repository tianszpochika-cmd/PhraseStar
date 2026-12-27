/** Local synthetic speech only. Never accepts user voice data or a client path. */
export type SkillAudioKind='WORD'|'COURSE'|'REFERENCE'|'SOUND'|'PAIR'
const record=(value:unknown):value is Record<string,unknown>=>!!value && typeof value==='object' && !Array.isArray(value)
async function hash(value:string):Promise<string> {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
}

export async function skillAudio(kind:SkillAudioKind,ref:string,text:string,
  get:(path:string)=>Promise<unknown>,signal?:AbortSignal):Promise<Blob> {
  const english=text.normalize('NFC').trim().replace(/\s+/gu,' ')
  if(!english || english.length>1500 || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(ref))
    throw new Error('Invalid local audio reference')
  const contentDigest=await hash(english)
  const clipId=await hash(['LOCAL_SKILL_AUDIO_V1',kind,ref,contentDigest].join('|'))
  signal?.throwIfAborted()
  const response=await get('/media/local-skill-audio/'+clipId)
  signal?.throwIfAborted()
  const value=record(response)?response.data:null
  if(!record(value) || value.clipId!==clipId || value.contentDigest!==contentDigest
    || value.format!=='audio/wav' || value.language!=='en-US' || typeof value.wavBase64!=='string'
    || value.wavBase64.length>7_100_000 || value.wavBase64.length<60 || Object.keys(value).length!==5)
    throw new Error('Unverified local clip')
  const raw=atob(value.wavBase64)
  if(raw.length<=2248 || raw.length>5_292_044 || raw.length%2!==0 || raw.slice(0,4)!=='RIFF'
    || raw.slice(8,16)!=='WAVEfmt ' || raw.slice(36,40)!=='data') throw new Error('Invalid WAV header')
  const pcm=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)pcm[i]=raw.charCodeAt(i)
  const view=new DataView(pcm.buffer)
  if(view.getUint32(4,true)!==pcm.length-8 || view.getUint32(16,true)!==16
    || view.getUint16(20,true)!==1 || view.getUint16(22,true)!==1
    || view.getUint32(24,true)!==22050 || view.getUint32(28,true)!==44100
    || view.getUint16(32,true)!==2 || view.getUint16(34,true)!==16
    || view.getUint32(40,true)!==pcm.length-44) throw new Error('Invalid PCM clip')
  signal?.throwIfAborted()
  return new Blob([pcm],{type:'audio/wav'})
}
