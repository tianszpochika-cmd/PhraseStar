<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {consoleText,operationsText,releaseText} from '@englishflow/i18n/r5'
import {adminI18n} from '../platform/v2-foundation'
import {useAdminStore} from '../stores/admin'
import {listRecentRecoveries,type RecoveryView} from '../api/recovery'
defineProps<{inline?:boolean}>()
const emit=defineEmits<{select:[id:string]}>()
const msg=computed(()=>releaseText(adminI18n.locale))
const session=useAdminStore()
const next=ref<string|null>(null)
const rows=ref<RecoveryView[]>([])
const t=computed(()=>operationsText(adminI18n.locale))
const ui=computed(()=>consoleText(adminI18n.locale))
const failed=ref(false)
const busy=ref(false)
const person=session.principal?.subject
function label(status:string|null){
  const labels:Record<string,string>={REQUESTED:t.value.review,APPROVED:t.value.approved,REJECTED:t.value.rejected,EXECUTED:t.value.executed,FAILED:t.value.failed}
  return labels[status??'']??ui.value.recheck
}
async function load(more=false){
  if(!person || !session.can('admin.recovery.read') ||busy.value)return
  busy.value=true;failed.value=false
  try{
    const list=await listRecentRecoveries(more ? next.value??undefined : undefined)
    if(session.principal?.subject!==person)return
    rows.value=more ? [...rows.value,...list.items] : list.items
    next.value=list.next
  }catch{failed.value=true}
  finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <section v-if="session.can('admin.recovery.read')" data-recent-recovery class="r5-panel">
    <div class="r5-controls"><h3>{{ session.can('admin.recovery.command')?msg.recent:msg.myRequest }}</h3>
      <button class="r5-control alt" :disabled="busy" @click="load()">{{ ui.refresh }}</button>
      <RouterLink v-if="!inline" to="/recovery">{{ t.return }} →</RouterLink>
    </div>
    <p role="alert" v-if="failed">{{ t.unknown }}</p>
    <p v-if="!busy && !failed && !rows.length">{{ msg.noRequest }}</p>
    <button type="button" v-if="inline" v-for="item in rows" :key="item.recoveryId" class="entry" data-recovery-item @click="emit('select',item.recoveryId)">
      <strong>{{ item.subjectId }}</strong>
      <span>{{ label(item.status) }} · {{ item.status==='REQUESTED'?msg.nextReview:item.status==='APPROVED'?msg.nextExecute:msg.end }} {{ msg.open }} →</span>
    </button>
    <RouterLink v-if="!inline" v-for="item in rows" :key="item.recoveryId" class="entry" data-recovery-item :to="{path:'/recovery',query:{id:item.recoveryId}}">
      <strong>{{ item.subjectType }} · {{ item.subjectId }}</strong>
      <span>{{ label(item.status) }} · {{ item.requestedBy===person?msg.own:msg.other }} →</span>
    </RouterLink>
    <button v-if="next" type="button" class="r5-control alt" :disabled="busy" @click="load(true)">{{ msg.older }}</button>
  </section>
</template>
<style scoped>
.entry { width:100%; cursor:pointer; font-size:15px; line-height:1.5; text-align:left; border:1px solid var(--r5-line); display:flex; flex-wrap:wrap; gap:10px; margin-top:12px; padding:14px; justify-content:space-between; border-radius:14px; background:var(--r5-canvas); color:var(--r5-accent); overflow-wrap:anywhere; }
</style>
