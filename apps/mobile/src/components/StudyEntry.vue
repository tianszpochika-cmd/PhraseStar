<script setup lang="ts">
import {onShow} from '@dcloudio/uni-app'
import {computed,onMounted,ref} from 'vue'
import {requestStudyEntry, pendingIndex, getStudyMaterial, restoreReceipts, studySummary, workspaceFor, readingPrefs, type StudyEntryKind} from '@englishflow/api-client'
import {journeyText,revisionText} from '@englishflow/i18n/r5'
const emit=defineEmits<{progress:[value:{code:string;version:number;label:string}]}>()
const props=defineProps<{kind:StudyEntryKind}>()
import {useSessionStore} from '../stores/session'
import {b10UiLocale} from '../platform/b10-foundation'
import {mobileApiClient} from '../api/client'
import {openUniPage,getUniRuntime} from '../platform/uni-runtime'
const session=useSessionStore()
const owner=computed(()=>session.verifiedSubject??'')
const t=computed(()=>journeyText(b10UiLocale.value))
const ux=computed(()=>revisionText(b10UiLocale.value))
const readPrefs=(key:string)=>getUniRuntime().getStorageSync(key)
const read=(path:string)=>mobileApiClient.request<unknown>(path)
const saved=ref('')
const pending=ref(0)
let mounted=false
onMounted(()=>{mounted=true;void refresh()})
onShow(()=>{if(mounted)void refresh()})
async function refresh(){
  saved.value=''
  pending.value=0
  const person=owner.value
  if(!session.isLearningReady || !person)return
  try {
    const index=pendingIndex(readPrefs('study.pending.'+person))
    pending.value=Object.keys(index).length
    if(props.kind!=='reading' && props.kind!=='card')return
    const io={read,active:()=>session.isLearningReady && owner.value===person,newKey:()=>'',write:async()=>{throw new Error('READ_ONLY')}}
    const m=await getStudyMaterial(io)
    if(!io.active())return
    const state=workspaceFor(person)
    await restoreReceipts(io,state,m,index)
    if(!io.active())return
    if(props.kind==='card') {
      saved.value=studySummary(state,m.questions.word).answered ? m.word?.blocks[0]?.text??'' : ''
      return
    }
    if(!m.reading)return
    const result=studySummary(state,m.questions.reading)
    const prefs=readingPrefs(readPrefs(['reading.ui',person,m.reading.id,m.reading.version].join('.')),m.reading)
    const done=result.next<0 && result.answered>0
    const position=ux.value.continueAt+(prefs.paragraph+1)+t.value.of
    const label=[...(done?[t.value.complete]:[]),position,result.answered+'/'+m.questions.reading.length].join(' · ')
    saved.value=m.reading.title+' · '+label
    emit('progress',{code:m.reading.code,version:m.reading.version,label})
  } catch { saved.value='' }
}
const caption=computed(()=>{
  if(props.kind==='pending')return ux.value.waiting+' · '+pending.value
  if(props.kind==='reading')return saved.value||t.value.book
  if(props.kind==='card')return ux.value.card+' · '+saved.value+' · '+ux.value.free
  if(props.kind==='recap' || props.kind==='reading-recap')return ux.value.returnRecap
  return ux.value.extra+' · '+(props.kind==='grammar'?t.value.grammar:t.value.start)
})
function open(){
  if(!session.isLearningReady || !owner.value)return
  requestStudyEntry(owner.value,props.kind)
  void openUniPage('/pages/home/home')
}
</script>
<template>
  <button v-if="session.isLearningReady && (kind!=='pending'||pending>0) && (kind!=='card'||saved)" type="button" tabindex="0" role="button" class="r5-control alt desk-entry" :data-lesson="kind" @click="open">
    {{ caption }} ↗
  </button>
</template>
<style scoped>
button.desk-entry { white-space:normal; max-width:100%; box-sizing:border-box; padding:10px 16px; height:auto; margin:8px 0; font-size:15px; font-weight:650; min-height:46px; line-height:1.5; position:relative; border-radius:24px; background:var(--r5-tint); color:var(--r5-accent); }
button.desk-entry::after { border:none; }
</style>
