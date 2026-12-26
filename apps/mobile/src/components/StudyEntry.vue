<script setup lang="ts">
import {onPageShow} from '../platform/page-show'
import {computed,onMounted,ref} from 'vue'
import {requestStudyEntry, pendingIndex, getStudyMaterial, restoreReceipts, studySummary, workspaceFor, readingPrefs, type StudyEntryKind} from '@englishflow/api-client'
import {journeyText,revisionText} from '@englishflow/i18n/r5'
const emit=defineEmits<{progress:[value:{code:string;version:number;label:string}]}>()
/** A line of a list, or the main card of a page. */
const props=withDefaults(defineProps<{kind:StudyEntryKind;look?:'row'|'hero'}>(),{look:'row'})
import {useSessionStore} from '../stores/session'
import {b10UiLocale} from '../platform/b10-foundation'
import {mobileApiClient} from '../api/client'
import {openUniPage,getUniRuntime} from '../platform/uni-runtime'
import {mobileT} from '../platform/experience'
import {SPOTS,type SpotName} from '../theme/spots'
import StarArt from './StarArt.vue'
import StarRow from './StarRow.vue'
import StarSky from './StarSky.vue'
const session=useSessionStore()
const owner=computed(()=>session.verifiedSubject??'')
const t=computed(()=>journeyText(b10UiLocale.value))
const ux=computed(()=>revisionText(b10UiLocale.value))
const readPrefs=(key:string)=>getUniRuntime().getStorageSync(key)
const read=(path:string)=>mobileApiClient.request<unknown>(path)
const saved=ref('')
const bookTitle=ref('')
const pending=ref(0)
let mounted=false
let shownFor=''
onMounted(()=>{mounted=true;void refresh()})
onPageShow(()=>{if(mounted)void refresh()})
async function refresh(){
  const person=owner.value
  // Clear only for someone else. Rows that vanish and come back make the page jump.
  if(person!==shownFor || !session.isLearningReady){ saved.value=''; bookTitle.value=''; pending.value=0 }
  shownFor=person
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
    const label=[done?t.value.complete:position,result.answered+'/'+m.questions.reading.length].join(' · ')
    bookTitle.value=m.reading.title
    saved.value=label
    emit('progress',{code:m.reading.code,version:m.reading.version,label})
  } catch { saved.value='' }
}
const SPOT:Record<StudyEntryKind,SpotName>={pending:'review',word:'word',card:'recall',grammar:'grammar',reading:'reading',recap:'report','reading-recap':'report'}
const row=computed(()=>{
  switch(props.kind){
    case 'pending': return {title:ux.value.waiting,note:String(pending.value)}
    case 'reading': return {title:mobileT('subjects.reading'),note:[bookTitle.value,saved.value].filter(Boolean).join(' · ')||t.value.book}
    case 'card': return {title:mobileT('subjects.recall'),note:saved.value}
    case 'grammar': return {title:mobileT('subjects.grammar'),note:t.value.drill}
    case 'word': return {title:mobileT('subjects.word'),note:t.value.first}
    default: return {title:ux.value.returnRecap,note:''}
  }
})
function open(){
  if(!session.isLearningReady || !owner.value)return
  requestStudyEntry(owner.value,props.kind)
  void openUniPage('/pages/home/home')
}
</script>
<template>
  <template v-if="session.isLearningReady && (kind!=='pending'||pending>0) && (kind!=='card'||saved)">
    <StarRow v-if="look==='row'" :name="SPOT[kind]" :title="row.title" :note="row.note" :data-lesson="kind" @open="open" />
    <button v-else type="button" tabindex="0" role="button" class="star-hero" :class="`star-tone--${SPOTS[SPOT[kind]].tone}`" :data-lesson="kind" @click="open">
      <StarSky :tone="SPOTS[SPOT[kind]].tone" />
      <view class="star-hero__copy"><text class="star-hero__kicker">{{ row.title }}</text><text class="star-hero__title">{{ bookTitle||row.note }}</text><text v-if="saved" class="star-hero__note">{{ saved }}</text></view>
      <StarArt :name="SPOT[kind]" :size="104" live />
    </button>
  </template>
</template>
