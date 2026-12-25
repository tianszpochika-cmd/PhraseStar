<script setup lang="ts">
import {onPageShow} from '../platform/page-show'
import {computed,onMounted,ref} from 'vue'
import {requestStudyEntry, pendingIndex, getStudyMaterial, restoreReceipts, studySummary, workspaceFor, readingPrefs, type StudyEntryKind} from '@englishflow/api-client'
import {journeyText,revisionText} from '@englishflow/i18n/r5'
const emit=defineEmits<{progress:[value:{code:string;version:number;label:string}]}>()
/** `wide` is a card of its own with the planet of the feature, `tile` stands in a grid, and a row is a line in a list. */
const props=withDefaults(defineProps<{kind:StudyEntryKind;look?:'row'|'wide'|'tile'}>(),{look:'row'})
import {useSessionStore} from '../stores/session'
import {b10UiLocale} from '../platform/b10-foundation'
import {mobileApiClient} from '../api/client'
import {openUniPage,getUniRuntime} from '../platform/uni-runtime'
import {mobileT} from '../platform/experience'
import {SPOTS,type SpotName} from '../theme/spots'
import AppIcon from './AppIcon.vue'
import StarArt from './StarArt.vue'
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
    const label=[...(done?[t.value.complete]:[]),position,result.answered+'/'+m.questions.reading.length].join(' · ')
    bookTitle.value=m.reading.title
    saved.value=label
    emit('progress',{code:m.reading.code,version:m.reading.version,label})
  } catch { saved.value='' }
}
const SPOT:Record<StudyEntryKind,SpotName>={pending:'review',word:'word',card:'recall',grammar:'grammar',reading:'reading',recap:'report','reading-recap':'report'}
const spot=computed(()=>SPOTS[SPOT[props.kind]])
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
  <button v-if="session.isLearningReady && (kind!=='pending'||pending>0) && (kind!=='card'||saved)" type="button" tabindex="0" role="button"
    :class="look==='row' ? 'ios-row desk-entry' : ['star-card', `star-card--${look}`, `star-tone--${spot.tone}`]" :data-lesson="kind" @click="open">
    <template v-if="look==='row'">
      <view class="ios-tile" :class="`ios-tile--${spot.tone}`" aria-hidden="true"><AppIcon :name="spot.icon" :size="20" /></view>
      <view class="ios-row__copy"><text class="ios-row__title">{{ row.title }}</text><text v-if="row.note" class="ios-row__desc">{{ row.note }}</text></view>
      <AppIcon name="chev" :size="18" />
    </template>
    <template v-else>
      <StarArt v-if="look==='tile'" :name="SPOT[kind]" :size="66" />
      <view class="star-card__copy"><text class="star-card__title">{{ row.title }}</text><text v-if="row.note" class="star-card__note">{{ row.note }}</text></view>
      <StarArt v-if="look==='wide'" :name="SPOT[kind]" :size="92" live />
    </template>
  </button>
</template>
<style scoped>
/* On its own the row is a card. Inside a group it is one line of the list. */
.desk-entry:not(.ios-group > .desk-entry) { margin: 0 0 12px; border: 1px solid var(--ios-edge); border-radius: 20px; background: var(--ios-card); box-shadow: var(--ios-shadow); }
</style>
