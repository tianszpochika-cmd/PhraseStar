<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {ElMessageBox} from 'element-plus'
import type {B9AdminContentState} from '@englishflow/contracts'
import {consoleText,operationsText} from '@englishflow/i18n/r5'
import {adminI18n} from '../platform/v2-foundation'
import {adminClient} from '../api/client'
import {cancelSchedule,readScheduledTasks,schedulePublish} from '../api/content-items'
import {useAdminStore} from '../stores/admin'
import {createClientId} from '../platform/client-id'

const session=useAdminStore()
const props=defineProps<{compact?:boolean}>()
const t=computed(()=>operationsText(adminI18n.locale))
const labels=computed(()=>consoleText(adminI18n.locale))
const busy=ref(false)
const error=ref(false)
const note=ref('')
const packs=ref<readonly B9AdminContentState[]>([])
const time=ref('')
const selected=ref('')
const scheduled=computed(()=>packs.value.flatMap(p=>readScheduledTasks(p)).filter(item=>item.status==='SCHEDULED'))
const eligible=computed(()=>packs.value.filter(p=>p.latestStatus==='APPROVED' && p.versions.some(v=>v.status==='APPROVED')
  && !scheduled.value.some(task=>task.targetType==='PACK' && task.targetRef===p.contentCode)))
const pack=computed(()=>eligible.value.find(p=>p.contentCode===selected.value))
const allowed=computed(()=>session.can('admin.content.publish')&&session.can('content:publish'))
const owner=session.principal?.subject
let last:{payload:string; key:string}|undefined
async function load(){
  if(!allowed.value || !owner)return
  busy.value=true;error.value=false
  try{
    const result:B9AdminContentState[]=[]
    const visited=new Set<string>()
    let cursor=''
    for(;;){
      const reply=await adminClient.request<{data:B9AdminContentState[];meta:{hasMore:boolean;nextCursor?:string}}>('/admin/content-commands?kind=PACK&pageSize=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''))
      if(session.principal?.subject!==owner)return
      if(!Array.isArray(reply.data) || typeof reply.meta?.hasMore!=='boolean')throw new Error('INVALID_PAGE')
      result.push(...reply.data)
      if(!reply.meta.hasMore)break
      cursor=reply.meta.nextCursor??''
      if(!cursor||visited.has(cursor)||visited.size>=99)throw new Error('INVALID_CURSOR')
      visited.add(cursor)
    }
    packs.value=result
    if(!pack.value)selected.value=eligible.value[0]?.contentCode??''
  }catch{packs.value=[];error.value=true}
  finally{busy.value=false}
}
async function change(cancel?:{packCode:string;taskId:string}){
  if(!allowed.value ||busy.value||error.value)return
  const choice=pack.value
  const approved=choice?.versions.filter(v=>v.status==='APPROVED').at(-1)
  const when=new Date(time.value)
  if(!cancel&&(!choice||!approved||!Number.isSafeInteger(approved.stateVersion)||!(when.getTime()>Date.now()))){note.value=t.value.future;return}
  const message=cancel?t.value.cancel+' · '+cancel.packCode:choice?.title+' · v'+approved?.versionNumber+' · '+when.toLocaleString(adminI18n.locale)
  busy.value=true
  try{
    const ok=await ElMessageBox.confirm(message,t.value.check,{confirmButtonText:labels.value.submit,cancelButtonText:labels.value.cancel}).then(()=>true,()=>false)
    if(!ok || !allowed.value || owner!==session.principal?.subject)return
    if(cancel)await cancelSchedule(cancel.packCode,cancel.taskId)
    else if(choice&&approved){
      const input={packCode:choice.contentCode,targetType:'PACK' as const,targetRef:choice.contentCode,expectedStateVersion:Number(approved.stateVersion),runAt:when.toISOString()}
      const payload=JSON.stringify(input)
      if(last?.payload!==payload)last={payload,key:createClientId('schedule')}
      await schedulePublish(input,last.key)
      last=undefined
    }
    note.value=cancel?labels.value.saved:t.value.scheduled
    await load()
  }catch{note.value=labels.value.uncertain}
  finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <section v-if="allowed" data-release-schedule class="r5-panel">
    <div class="r5-controls"><h3>{{ t.schedule }}</h3><button class="r5-control alt" :disabled="busy" @click="load">{{ labels.refresh }}</button></div>
    <p v-if="error" role="alert">{{ labels.loadError }}</p>
    <p v-if="note" role="status">{{ note }}</p>
    <div v-for="entry in scheduled" :key="entry.taskId" class="r5-controls r5-notice" data-scheduled>
      <strong>{{ entry.targetRef }}</strong><span>{{ new Date(entry.runAt).toLocaleString(adminI18n.locale) }} · {{ t.scheduled }}</span>
      <button v-if="!compact" class="r5-control alt" :disabled="busy" @click="change(entry)">{{ t.cancel }}</button>
    </div>
    <div v-if="!compact && eligible.length" class="r5-controls">
      <label>{{ labels.name }}<select v-model="selected" :disabled="busy"><option v-for="item in eligible" :key="item.contentCode" :value="item.contentCode">{{ item.title }}</option></select></label>
      <label>{{ t.time }}<input v-model="time" data-schedule-time type="datetime-local" :disabled="busy" /></label>
      <button class="r5-control" data-schedule-create :disabled="busy||!pack||!time" @click="change()">{{ t.create }}</button>
    </div>
    <p v-else-if="!error && !busy && !scheduled.length">{{ compact ? labels.none:t.scheduledEmpty }}</p>
    <RouterLink v-if="compact && eligible.length" to="/content#schedules">{{ t.create }} · {{ eligible.length }} →</RouterLink>
  </section>
</template>
<style scoped>
section { display:grid;gap:16px; }
section:target { scroll-margin-block-start: calc(2 * var(--v2-space-12)); }
select,input { width:100%; max-width:320px; display:block; border:1px solid var(--r5-line); color:var(--r5-ink); background:var(--r5-canvas); border-radius:12px; min-height:46px; padding:8px 16px; margin-top:6px; }
.r5-controls { align-items:end; }
h3 { margin:0 auto 0 0; align-self:center; }
</style>
