<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { ElMessage } from 'element-plus'
import type { LocalItemRevision } from '@englishflow/contracts'
import { authLocale } from '../auth/i18n'
import { editorialItems } from '../../../../packages/i18n/src/editorial-items'
import { useAdminStore } from '../stores/admin'
import { confirmDiscard,useUnsavedChanges } from '../platform/unsaved'
import { explainContentError,isVersionConflict } from '../platform/content-review'
import { itemRevisions,upsertItem,listItems,type ContentItemRow } from '../api/content-items'
import { draftFor,editedFields,issue,known,restoreRevision,unsupportedFields,evidenceBlocks,type Kind } from '../domain/editorial-item'
import EditorialItemForm from './EditorialItemForm.vue'
import EditorialTrial from './EditorialTrial.vue'

const props=defineProps<{rows:readonly ContentItemRow[];pack:string;local:boolean}>()
const emit=defineEmits<{saved:[]}>()
const session=useAdminStore()
const generation=session.authGeneration
let alive=true
const active=()=>alive && session.authGeneration===generation && session.isAuthenticated && session.can('admin.content.read')
const writer=computed(()=>session.can('content:write') && session.can('admin.content.write') && active())
const t=computed(()=>editorialItems(authLocale.value))
const open=ref(false)
const busy=ref(false)
const current=shallowRef<ContentItemRow>()
const base=shallowRef<ContentItemRow>()
const restored=ref(false)
const draft=ref(draftFor())
const savedForm=ref('')
const trial=ref(false)
const readOnly=ref(false)
const showHistory=ref(false)
const history=shallowRef<readonly LocalItemRevision[]>([])
const next=ref<string>()
const latest=shallowRef<ContentItemRow>()
const stale=ref(false)
const notice=ref('')
const uncertain=ref(false)
let pending:string|undefined
const dirty=computed(()=>open.value&&!readOnly.value&&(restored.value||savedForm.value!==JSON.stringify(draft.value)))
useUnsavedChanges(dirty)
const legacy=computed(()=>!!base.value && unsupportedFields(base.value))
const unknown=computed(()=>!!base.value && Object.keys(base.value.fields).some(key=>!known.has(key)))
const problem=computed(()=>issue(draft.value,props.rows,base.value))
const locked=computed(()=>busy.value || readOnly.value || legacy.value || stale.value || uncertain.value || !writer.value)
const editable=computed(()=>!current.value || !['ARCHIVED','IN_REVIEW'].includes(current.value.availability))

function populate(row?:ContentItemRow){
  current.value=base.value=row
  draft.value=draftFor(row)
  savedForm.value=JSON.stringify(draft.value)
  latest.value=undefined
  notice.value=''
  pending=undefined
  restored.value=uncertain.value=showHistory.value=trial.value=stale.value=false
  history.value=[]
  next.value=undefined
}
function begin(row?:ContentItemRow,inspect=false) {
  if(!active() || busy.value || open.value || row && row.packCode!==props.pack)return
  populate(row)
  readOnly.value=!writer.value || !editable.value
  trial.value=inspect || readOnly.value
  open.value=true
}
async function chooseKind(kind:Kind){
  if(locked.value||current.value||kind===draft.value.kind)return
  const prior=draftFor(undefined,draft.value.kind)
  if(!await confirmDiscard(JSON.stringify(prior)!==JSON.stringify(draft.value)))return
  if(active())draft.value=draftFor(undefined,kind)
}
async function close(done?:()=>void){
  if(busy.value||!await confirmDiscard(dirty.value))return
  if(done)done()
  else open.value=false
}
function reset(){
  if(!open.value)populate()
}
onBeforeUnmount(()=>{alive=false;populate()})
defineExpose({begin})

async function historyPage(more=false) {
  const row=current.value
  if(!row||busy.value||!writer.value||!props.local)return
  busy.value=true
  notice.value=''
  showHistory.value=true
  try {
    const response=await itemRevisions(row,more?next.value:undefined)
    if(!active())return
    if(response.currentStateVersion!==row.stateVersion){
      stale.value=true
      await loadLatest(row)
      return
    }
    if(more && response.versions[0]?.stateVersion>=history.value[history.value.length-1]?.stateVersion)throw new Error('ITEM_HISTORY_INVALID')
    history.value=more?[...history.value,...response.versions]:response.versions
    next.value=response.nextCursor
  } catch(error){
    if(!active())return
    notice.value=denied(error)?t.value.denied:t.value.cannotRead
  } finally {busy.value=false}
}

function denied(error:unknown){
  return typeof error==='object' && error!==null && 'status' in error && [401,403].includes(Number(error.status))
}
async function restore(version:LocalItemRevision) {
  if(!current.value||locked.value||!editable.value||!await confirmDiscard(dirty.value)||!active())return
  const historic=restoreRevision(current.value,version)
  base.value=historic
  draft.value=draftFor(historic)
  restored.value=true
  trial.value=showHistory.value=false
  notice.value=''
}
async function loadLatest(row:ContentItemRow) {
  // Never silently transfer edits onto a newer pin. Fetch the original row
  // even if concurrent changes moved it beyond the current filter or page.
  let cursor:string|undefined
  const seen=new Set<string>()
  try {
    do {
      const page=await listItems({packCode:row.packCode,kind:row.kind,cursor,limit:50})
      if(!active())return
      const found=page.rows.find(item=>item.itemId===row.itemId && item.packCode===row.packCode)
      if(found){latest.value=found;return}
      if(!page.nextCursor || seen.has(page.nextCursor))break
      cursor=page.nextCursor
      seen.add(cursor)
    }while(seen.size<100)
    notice.value=t.value.cannotRead
  }catch(error){if(active())notice.value=denied(error)?t.value.denied:t.value.cannotRead}
}
async function reload(){
  if(!latest.value||!await confirmDiscard(dirty.value)||!active())return
  populate(latest.value)
  readOnly.value=!writer.value||!editable.value
  trial.value=readOnly.value
}
async function save() {
  if(!active()||!writer.value||!editable.value||busy.value||stale.value||legacy.value||problem.value||!dirty.value)return
  const row=current.value
  busy.value=true
  notice.value=''
  try {
    const fields=editedFields(draft.value,base.value,props.rows)
    pending??='item-'+crypto.randomUUID()
    const receipt=await upsertItem(props.pack,{itemId:row?.itemId,kind:draft.value.kind,stem:draft.value.stem.trim(),fields},
      row?.stateVersion,pending)
    if(!active())return
    if(!receipt.itemId || receipt.itemStateVersion!==(row?.stateVersion??0)+1 || receipt.itemStatus!=='DRAFT'
      || row && receipt.itemId!==row.itemId)throw new Error('RECEIPT_INCOMPLETE')
    ElMessage.success(t.value.stored)
    open.value=false
    emit('saved')
  }catch(error){
    if(!active())return
    if(row && isVersionConflict(error)){
      stale.value=true
      uncertain.value=false
      pending=undefined
      await loadLatest(row)
    }else if(denied(error)){
      notice.value=t.value.denied
      pending=undefined
      uncertain.value=false
    }else if(typeof error==='object' && error!==null && 'status' in error && error.status===429) {
      uncertain.value=true
      notice.value=t.value.limited
    }else if(typeof error==='object' && error!==null && 'status' in error && Number(error.status)>=400 && Number(error.status)<500) {
      pending=undefined
      uncertain.value=false
      notice.value=explainContentError(error,t.value.failed)
    }else {
      uncertain.value=!!pending
      notice.value=t.value.failed
    }
  }finally {busy.value=false}
}
</script>

<template>
  <el-dialog v-model="open" :before-close="close" :close-on-click-modal="false" @closed="reset"
    :title="readOnly?t.readOnly:current?t.edit:t.newItem" width="min(820px,96vw)" top="4vh" destroy-on-close>
    <section data-item-workbench class="item-workbench" :aria-busy="busy">
      <div class="bar">
        <el-tag>{{ t.pack }} · {{ pack }}</el-tag>
        <span v-if="current">{{ t.identity }} · {{ current.itemId }} · {{ t.version }} {{ current.stateVersion }}</span>
        <el-button v-if="writer && current && local" data-item-history :disabled="busy" @click="historyPage()">{{ t.history }}</el-button>
      </div>
      <el-alert v-if="notice" data-item-notice :title="notice" type="error" :closable="false"/>
      <div v-if="stale" data-item-conflict role="alert" class="history">
        <strong>{{ t.stale }}</strong>
        <p v-if="latest">{{ t.current }} {{ latest.stateVersion }} · {{ latest.stem }}</p>
        <el-button v-if="latest" data-item-load-latest @click="reload">{{ t.reload }}</el-button>
        <el-button v-else :disabled="busy" @click="historyPage()">{{ t.retry }}</el-button>
      </div>
      <section v-if="showHistory&&!stale" class="history" data-item-history-pane>
        <p>{{ t.restoreHint }}</p>
        <div v-for="version in history" :key="version.stateVersion" class="revision" :data-item-revision="version.stateVersion">
          <div>
            <strong>{{ t.version }} {{ version.stateVersion }} · {{ t.states[version.availability] }}</strong>
            <small> · {{ new Date(version.updatedAt).toLocaleString(authLocale) }}</small>
            <p>{{ version.stem }}</p>
            <p v-if="version.withheld">{{ t.withheld }}</p>
          </div>
          <el-button v-if="editable && current && version.stateVersion<current.stateVersion" data-item-restore
            :disabled="locked||version.withheld||unsupportedFields(version)" @click="restore(version)">{{ t.loadVersion }}</el-button>
        </div>
        <el-button v-if="next" :loading="busy" data-item-older @click="historyPage(true)">{{ t.older }}</el-button>
        <el-button :disabled="busy" @click="showHistory=false">{{ t.back }}</el-button>
      </section>
      <template v-else>
        <el-alert v-if="legacy||unknown||restored" :closable="false" type="info"
          :title="legacy?t.legacy:restored?t.restorePending:t.privateFields"/>
        <p v-else class="subtle">{{ t.editingHint }}</p>
        <EditorialTrial v-if="trial" :draft="draft" :passage="evidenceBlocks(draft,rows)" :disabled="!!problem"/>
        <EditorialItemForm v-else v-model="draft" :fresh="!current" :item-id="current?.itemId"
          :rows="rows" :locked="locked" @kind="chooseKind"/>
        <p v-if="!readOnly&&problem" class="problem" role="status" data-item-problem>{{ t[problem] }}</p>
      </template>
    </section>
    <template #footer>
      <el-space wrap>
        <el-button :disabled="busy" data-item-close @click="close()">{{ t.close }}</el-button>
        <el-button v-if="!showHistory && !readOnly" data-item-preview :disabled="busy" @click="trial=!trial">{{ trial?t.back:t.preview }}</el-button>
        <el-button v-if="!readOnly&&!showHistory" data-item-save type="primary" :loading="busy"
          :disabled="(locked&&!uncertain)||!!problem||!dirty" @click="save">
          {{ uncertain?t.retrySave:restored?t.restore:t.save }}
        </el-button>
      </el-space>
    </template>
  </el-dialog>
</template>
<style scoped>
.item-workbench { display:grid; gap:var(--v2-space-3,12px); max-height:66vh; overflow:auto; overflow-wrap:anywhere; padding:var(--v2-space-1,4px) }
.item-workbench p { margin:0; line-height:1.6 }
.bar,.revision { display:flex; flex-wrap:wrap; align-items:center; gap:var(--v2-space-2,8px) }
.revision { justify-content:space-between; border-bottom:1px solid var(--el-border-color); padding-block:var(--v2-space-2,8px) }
.history {display:grid; gap:var(--v2-space-2,8px); justify-items:start}
.history .revision {width:100%}
.subtle {color:var(--el-text-color-secondary)}
.problem { color:var(--el-color-danger); font-weight:600 }
</style>
