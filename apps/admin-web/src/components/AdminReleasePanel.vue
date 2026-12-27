<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PublicationDiff from './PublicationDiff.vue'
import { releaseText, consoleText } from '@englishflow/i18n/r5'
import { adminI18n } from '../platform/v2-foundation'
import { createClientId } from '../platform/client-id'
import { adminClient, AdminApiError } from '../api/client'
import { readWorkspace } from '../api/release-workspace'
import { canPerform, releaseState, type ReleaseAction, type ReleaseRow } from '../domain/release-workspace'
import { denialCopy, gapCopy, modeCopy, type ReleaseMode } from '../domain/content-release'
import { useAdminStore } from '../stores/admin'

const props=defineProps<{compact?:boolean}>()
const emit=defineEmits<{ ready: [] }>()
const session=useAdminStore()
const router=useRouter()
const route=useRoute()
const t=computed(()=>consoleText(adminI18n.locale))
const release=computed(()=>releaseText(adminI18n.locale))
function nextStep(row:ReleaseRow){
  const labels:Record<string,string>={DRAFT:release.value.edit,REVIEW_L1:release.value.firstReview,REVIEW_L2:release.value.finalReview,APPROVED:release.value.publish,PUBLISHING:release.value.sync,PUBLISHED:release.value.catalog}
  return labels[releaseState(row)]
}
const rows=ref<ReleaseRow[]>([])
const selectedCode=ref('')
const title=ref('')
const draft=ref('')
const reason=ref('')
const rights=ref('')
const report=ref('')
const filter=ref<'all'|'mine'|'waiting'>('all')
const loading=ref(false)
const busy=ref(false)
const denied=ref(false)
const failed=ref(false)
const notice=ref('')
const view=ref<'preview'|'confirm'|'diff'|'publication'|null>(null)
const large=ref(false)
const confirmed=ref(false)
const mode=ref<ReleaseMode>()
const creating=ref(false)
const can=(p:string)=>session.can(p)
const editor=computed(()=>can('content:write'))
const publisher=computed(()=>can('content:publish'))
const picked=computed(()=>rows.value.find(item=>item.contentCode===selectedCode.value))
const allowedCode=computed(()=>!picked.value && !!title.value.trim() && /^[a-z][a-z0-9._:-]{1,127}$/.test(selectedCode.value))
const visible=computed(()=>rows.value.filter(item=>{
  const actionable=item.allowedActions.some(a=>canPerform(can,item,a))
  if(filter.value==='mine')return actionable
  if(filter.value==='waiting')return !actionable && ['DRAFT','IN_REVIEW','APPROVED'].includes(item.status)
  return true
}))
const enabled=(action:ReleaseAction)=>!busy.value && !loading.value && !failed.value && canPerform(can,picked.value,action)
const labels=computed(()=>({EDIT:t.value.edit,SUBMIT:t.value.submitReview,REVIEW_L1:t.value.REVIEW_L1,REVIEW_L2:t.value.REVIEW_L2,PUBLISH:t.value.PUBLISH,SYNC:t.value.SYNC,UNPUBLISH:t.value.UNPUBLISH,FORCE_OFFLINE:t.value.FORCE_OFFLINE}))
const actions:ReleaseAction[]=['EDIT','SUBMIT','REVIEW_L1','REVIEW_L2','PUBLISH','SYNC','UNPUBLISH','FORCE_OFFLINE']
const shown=computed(()=>actions.filter(action=>enabled(action)))
const decision=ref<ReleaseAction|'MODE'|'CREATE'|'BIND_RIGHTS'|'BIND_REPORT'>('SUBMIT')
const owner=()=>session.principal?.subject
const cache=()=> 'release.ui.'+owner()
let request=0
type Intent={key:string;body:Record<string,unknown>;owner:string|undefined}
const pending=ref<Intent>()
function caption(row:ReleaseRow){
  const key=releaseState(row)
  return Object.hasOwn(t.value,key)?t.value[key as keyof typeof t.value]:key
}
function remember() {
  if(!owner())return
  try { sessionStorage.setItem(cache(),JSON.stringify({code:selectedCode.value,filter:filter.value})) }catch{ /* no preference storage */ }
}
function choose(row:ReleaseRow){
  creating.value=false;selectedCode.value=row.contentCode;title.value=row.title;draft.value=row.body;mode.value=row.reviewMode
  rights.value='';report.value='';reason.value=''
  remember()
}
function openRow(row:ReleaseRow){
  if(props.compact){void router.push({path:'/content',query:{release:row.contentCode,filter:filter.value}});return}
  choose(row)
}
function startDraft(){
  selectedCode.value='';title.value='';draft.value='';notice.value='';creating.value=true
}
async function load(prefer=selectedCode.value){
  const scope=owner(), turn=++request
  if(!scope || !can('admin.content.read'))return
  if(failed.value||denied.value)notice.value=''
  loading.value=true;failed.value=false;denied.value=false
  try{
    const all=await readWorkspace()
    if(turn!==request || owner()!==scope)return
    rows.value=all
    const found=all.find(row=>row.contentCode===prefer) ?? visible.value.find(row=>row.allowedActions.some(a=>canPerform(can,row,a))) ?? visible.value[0]
    if(found) choose(found)
    else if(all[0]) mode.value=all[0].reviewMode
    if(!all.length && editor.value) startDraft()
  }catch(error){
    if(turn!==request || owner()!==scope)return
    rows.value=[];failed.value=true;denied.value=error instanceof AdminApiError && error.status===403
    notice.value=denied.value?denialCopy():t.value.loadError
  }finally{if(turn===request) loading.value=false}
}
function ask(op:typeof decision.value) {
  if(busy.value || loading.value || failed.value)return
  decision.value=op;confirmed.value=false;view.value='confirm'
}
function allowed(){
  const op=decision.value
  if(op==='MODE')return publisher.value && !!mode.value
  if(op==='CREATE')return editor.value && creating.value && !picked.value && !!title.value.trim() && /^[a-z][a-z0-9._:-]{1,127}$/.test(selectedCode.value)
  if(op==='BIND_RIGHTS' || op==='BIND_REPORT')return enabled('EDIT') && !!(op==='BIND_RIGHTS'?rights.value:report.value).trim()
  return enabled(op) && (!['UNPUBLISH','FORCE_OFFLINE'].includes(op)||!!reason.value.trim())
}
async function execute(command:Intent){
  if(busy.value || !command.owner || command.owner!==owner())return
  busy.value=true;pending.value=command;notice.value='';denied.value=false
  try{
    const response=await adminClient.request<{data:{reviewMode?:ReleaseMode}}>('/admin/content-commands',{
      method:'POST',body:command.body,headers:{'Idempotency-Key':command.key},
    })
    if(owner()!==command.owner)return
    pending.value=undefined
    if(response.data.reviewMode)mode.value=response.data.reviewMode
    const reading=command.body.command==='RELEASE_MODE' && !command.body.mode
    notice.value=reading && mode.value ? modeCopy(mode.value):t.value.saved
    await load(String(command.body.contentCode))
  }catch(error){
    if(owner()!==command.owner)return
    if(error instanceof AdminApiError && error.status>=400 && error.status<500){
      pending.value=undefined; denied.value=error.status===403
      notice.value=denied.value ? denialCopy() : error.status===409 ? t.value.conflict : error.message
      if(error.status===409)await load()
    }else notice.value=t.value.uncertain
  }finally{busy.value=false}
}
function readMode(){
  if(!can('admin.content.read') || pending.value)return
  void execute({owner:owner(),key:createClientId('release'),body:{command:'RELEASE_MODE',contentCode:selectedCode.value||'release-mode'}})
}
function apply(){
  if(!allowed() || pending.value || (decision.value==='PUBLISH' && !confirmed.value))return
  const op=decision.value
  const body:Record<string,unknown>={command:'RELEASE_'+op,contentCode:selectedCode.value||'release-mode'}
  if(picked.value){body.versionNumber=picked.value.versionNumber;body.expectedStateVersion=picked.value.stateVersion}
  if(op==='MODE')body.mode=mode.value==='SIMPLE'?'DUAL':'SIMPLE'
  if(op==='CREATE' || op==='EDIT'){body.title=title.value.trim();body.body=draft.value.trim()}
  if(op==='BIND_RIGHTS')body.copyrightRef=rights.value.trim()
  if(op==='BIND_REPORT'){body.reportRef=report.value.trim();body.reportMode=mode.value}
  if(op==='UNPUBLISH'||op==='FORCE_OFFLINE')body.reason=reason.value.trim()
  view.value=null
  void execute({body,key:createClientId('release'),owner:owner()})
}
function init(){
  let preferred=''
  try {const pref=JSON.parse(sessionStorage.getItem(cache())??'{}');preferred=String(pref.code??'');const selected=route.query.filter??pref.filter;filter.value=selected==='mine'||selected==='waiting'?selected:'all'}catch{ /* ignore invalid UI state */ }
  void load(typeof route.query.release==='string'?route.query.release:preferred).then(() => emit('ready'))
}
onMounted(init)
watch(owner,()=>{++request;rows.value=[];selectedCode.value='';pending.value=undefined;view.value=null;notice.value='';title.value='';draft.value='';if(owner())init()})
</script>
<template>
  <section class="desk-board" data-release-panel aria-live="polite">
    <header class="r5-controls">
      <h2>{{ compact?t.pending:t.release }}</h2>
      <button v-for="scope in (['all','mine','waiting'] as const)" :key="scope" class="r5-control" :class="{alt:filter!==scope}" :aria-pressed="filter===scope" @click="filter=scope;remember()">{{ t[scope] }}</button>
      <button class="r5-control alt" :disabled="loading||busy" @click="load()">{{ t.refresh }}</button>
      <template v-if="!compact">
        <button class="r5-control alt" :disabled="loading||busy||!!pending" @click="readMode">{{ t.mode }}</button>
        <button v-if="publisher" class="r5-control alt" :disabled="!mode||busy||!!pending" @click="ask('MODE')">{{ t.change }}</button>
        <button v-if="editor" class="r5-control" :disabled="loading||busy||!!pending" @click="startDraft">{{ t.new }}</button>
      </template>
    </header>
    <p v-if="mode && !compact" data-release-mode>{{ modeCopy(mode) }}</p>
    <p v-if="denied" role="alert" data-release-denial>{{ denialCopy() }}</p>
    <p v-else-if="notice" class="r5-notice" role="status" data-release-notice>{{ notice }}</p>
    <button v-if="pending && !busy" class="r5-control" @click="execute(pending)">{{ t.retry }}</button>
    <div class="board-grid" :class="{compact}">
      <div v-if="!failed" class="r5-panel queue" :aria-busy="loading">
        <template v-for="row in visible" :key="row.contentCode">
          <button class="work-row" :data-work-code="row.contentCode" :aria-pressed="selectedCode===row.contentCode" :disabled="busy||!!pending" @click="openRow(row)">
            <span><strong>{{ row.title }}</strong><small>{{ row.contentCode }} · v{{ row.versionNumber }}<template v-if="nextStep(row)"> · {{ nextStep(row) }}</template></small></span>
            <span class="badge">{{ caption(row) }}</span>
            <span>{{ t.detail }} ›</span>
          </button>
        </template>
        <p v-if="!loading&&!visible.length">{{ filter==='mine'?t.allDone:t.none }}</p>
      </div>
      <article v-if="!compact&&!failed&&(creating||picked)" class="r5-panel editor">
        <label>{{ t.code }}<input v-model.trim="selectedCode" :readonly="!creating" data-release-code maxlength="128" /></label>
        <label>{{ t.name }}<input v-model="title" data-release-title :readonly="!creating&&!enabled('EDIT')" maxlength="255" /></label>
        <label>{{ t.body }}<textarea v-model="draft" :readonly="!creating&&!enabled('EDIT')" rows="3" /></label>
        <template v-if="creating">
          <p v-if="!allowedCode">{{ t.needCode }}</p>
          <button class="r5-control" :disabled="!allowedCode||busy" @click="ask('CREATE')">{{ t.new }}</button>
        </template>
        <template v-else-if="picked">
          <p>{{ t.version }} {{ picked.versionNumber }} · {{ caption(picked) }} · {{ t.count }} {{ picked.reviewRecords }}</p>
          <div class="r5-controls">
            <button class="r5-control alt" @click="large=false;view='preview'">{{ t.preview }}</button>
            <button v-if="enabled('EDIT')" class="r5-control alt" data-draft-diff @click="view='diff'">{{ release.draftDiff }}</button>
            <button class="r5-control alt" data-release-diff @click="view='publication'">{{ release.publishDiff }}</button>
          </div>
          <div v-if="picked.gaps.length" class="r5-notice care" data-release-gaps>{{ t.missing }} · {{ picked.gaps.map(gapCopy).join(' / ') }}</div>
          <template v-if="enabled('EDIT')">
            <label v-if="picked.gaps.includes('copyright')">{{ t.rights }}<input v-model="rights" /><button class="r5-control alt" :disabled="!rights.trim()" @click="ask('BIND_RIGHTS')">{{ t.bindRights }}</button></label>
            <label v-if="picked.gaps.includes('reviewReport')">{{ t.report }}<input v-model="report" /><button class="r5-control alt" :disabled="!report.trim()" @click="ask('BIND_REPORT')">{{ t.bindReport }}</button></label>
          </template>
          <label v-if="enabled('UNPUBLISH') || enabled('FORCE_OFFLINE')">{{ t.reason }}<input v-model="reason" /></label>
          <p v-if="!shown.length&&!busy&&!loading" class="r5-notice">{{ t.readOnly }}</p>
          <div class="r5-controls">
            <button v-for="op in shown" :key="op" class="r5-control" :data-op="op" :disabled="!!pending || (['UNPUBLISH','FORCE_OFFLINE'].includes(op)&&!reason.trim())" @click="ask(op)">{{ labels[op] }}</button>
          </div>
        </template>
      </article>
    </div>
    <el-dialog :model-value="!!view" :title="view==='preview'?t.preview:view==='diff'?release.draftDiff:view==='publication'?release.publishDiff:t.confirmation" :width="large?'90%':'min(600px,94vw)'" @close="view=null;large=false">
      <template v-if="view==='preview'">
        <div class="learner-preview" :class="{large}"><h2>{{ title }}</h2><p>{{ draft }}</p></div>
        <button class="r5-control alt" :aria-pressed="large" @click="large=!large">{{ t.enlarged }}</button>
      </template>
      <template v-else-if="view==='diff'">
        <p v-if="picked?.body===draft&&picked.title===title">{{ t.unchanged }}</p>
        <template v-else><h3>{{ t.latest }}</h3><p>{{ picked?.title }} · {{ picked?.body }}</p><h3>{{ t.draft }}</h3><p>{{ title }} · {{ draft }}</p></template>
      </template>
      <PublicationDiff v-else-if="view==='publication' && picked" :row="picked" />
      <template v-else-if="view==='confirm'">
        <strong>{{ selectedCode }} · {{ title }} · {{ picked?.versionNumber }}</strong>
        <p>{{ t.check }} {{ (decision in labels)?labels[decision as ReleaseAction]:decision==='MODE'?t.change:decision==='CREATE'?t.new:decision==='BIND_REPORT'?t.bindReport:t.bindRights }}</p>
        <p v-if="decision==='MODE'">{{ modeCopy(mode==='DUAL'?'SIMPLE':'DUAL') }}</p>
        <template v-if="decision==='PUBLISH'">
          <h3>{{ t.scope }}</h3><PublicationDiff v-if="picked" :row="picked" />
          <label><input type="checkbox" v-model="confirmed" data-confirm-scope /> {{ t.confirmScope }}</label>
        </template>
      </template>
      <template #footer>
        <button class="r5-control alt" @click="view=null;large=false">{{ view==='confirm'?t.cancel:t.back }}</button>
        <button v-if="view==='confirm'" class="r5-control" data-confirm-action :disabled="!allowed() || (decision==='PUBLISH'&&!confirmed)" @click="apply">{{ t.submit }}</button>
      </template>
    </el-dialog>
  </section>
</template>
<style scoped>
.desk-board { color:var(--r5-ink); display:grid; gap:16px; min-width:0; }
.desk-board h2 { margin:0 auto 0 0; font-size:22px; }
.board-grid { display:grid; grid-template-columns:minmax(0,1fr) minmax(360px,.85fr); gap:18px; align-items:start; }
.compact { grid-template-columns:1fr }
.queue { display:grid; gap:10px; padding:16px; }
.work-row { display:flex; align-items:center; gap:12px; border:1px solid transparent; padding:16px; width:100%; text-align:left; border-radius:14px; background:var(--r5-canvas); color:var(--r5-accent); cursor:pointer; font-size:14px; flex-wrap:wrap; }
.work-row[aria-pressed=true] { border-color:var(--r5-accent); }
.work-row span:first-child { flex:1; min-width:120px; color:var(--r5-ink); }
.work-row small { display:block; margin-top:6px; color:var(--r5-muted); }
.badge { background:var(--r5-tint); color:var(--r5-accent); padding:5px 14px; border-radius:999px; }
.editor { display:grid; gap:16px; }
.editor label { display:grid; gap:6px; font-weight:600; }
.editor input,.editor textarea { width:100%; background:var(--r5-canvas); border:1px solid var(--r5-line); padding:12px; color:var(--r5-ink); border-radius:12px; font:inherit; box-sizing:border-box; }
.learner-preview { padding:24px; font-size:19px; background:var(--r5-canvas); border-radius:18px; margin-bottom:16px; white-space:pre-wrap; }
.learner-preview.large { font-size:28px; }
@media(max-width:1100px){.board-grid { grid-template-columns:1fr; }}
</style>
