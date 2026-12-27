<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import type { PlacementEditionItem, PlacementEditionWorkspace, PlacementEditionCommand } from '@englishflow/contracts'
import { AdminApiError } from '../api/client'
import { changeEdition, parseEdition, readEdition, validItems } from '../api/placement-editions'
import { ui } from '../platform/experience'
import { confirmDiscard, useUnsavedChanges } from '../platform/unsaved'
import { authLocale } from '../auth/i18n'
import { editorialItems } from '../../../../packages/i18n/src/editorial-items'
import { draftFor } from '../domain/editorial-item'
import EditorialTrial from './EditorialTrial.vue'

const props = defineProps<{edit:boolean, publish:boolean, review:boolean}>()
const t = (key: string, params?: Record<string, unknown>) => ui('placementBank.' + key, params)
const visible = ref(false)
const busy = ref(false)
const workspace = ref<PlacementEditionWorkspace>()
const items = ref<PlacementEditionItem[]>([])
const index = ref(0)
const item = computed(() => items.value[index.value])
const preview=ref(false)
watch(item,()=>{preview.value=false})
const previewCopy=computed(()=>editorialItems(authLocale.value))
const trialQuestion=computed(()=>{
  const q=item.value
  return q?{...draftFor(),stem:q.stem,options:q.options.map(o=>o.label),
    answerIndex:q.options.findIndex(o=>o.optionId===q.correctOption),
    explanation:q.explanation['zh-CN'],explanationEn:q.explanation['en-US']}:undefined
})
const title = ref('')
const baseline = ref('')
const payload = computed(() => JSON.stringify({title:title.value, source:'LOCAL_SYNTHETIC',items:items.value}))
const dirty = computed(() => visible.value && !!workspace.value && baseline.value !== payload.value)
useUnsavedChanges(dirty)
const error = ref('')
const saved = ref(false)
const file = ref<HTMLInputElement>()
const selected = computed(() => workspace.value?.selected)
const groups = ['VOCABULARY','BASIC_GRAMMAR','READING','LISTENING'] as const
const counts = computed(() => groups.map(skill => items.value.filter(q => q.dimension === skill).length))
const coverage = computed(() => counts.value.every((n,i) => n >= (i < 2 ? 3 : 2)))
type Action = PlacementEditionCommand['action']
const actions = computed<Action[]>(() => {
  if (dirty.value) return []
  switch (selected.value?.status) {
    case 'DRAFT': return props.edit ? ['SUBMIT'] : []
    case 'SUBMITTED': return props.review ? ['APPROVE','REJECT'] : []
    case 'APPROVED': return props.publish ? ['PUBLISH'] : []
    case 'PUBLISHED': return props.publish ? ['WITHDRAW'] : []
    case 'ARCHIVED': return props.publish ? ['ROLLBACK'] : []
    default: return []
  }
})
let intent: {fingerprint:string, key:string} | undefined
function replace(view: PlacementEditionWorkspace) {
  workspace.value = view
  title.value = view.selected?.title ?? ''
  items.value = [...(view.selected?.items ?? [])]
  index.value = 0
  baseline.value = payload.value
  intent = undefined
}
function fail(e: unknown) {
  const status = e instanceof AdminApiError ? e.status : 0
  error.value = ({400:'invalid',401:'login',403:'denied',404:'unavailable',409:'conflict',422:'invalid',429:'limited'} as Record<number,string>)[status] ?? 'failed'
}
const retryRead=ref(false)
let lastVersion:number|undefined
async function load(version?:number) {
  if (busy.value || !(await confirmDiscard(dirty.value))) return
  visible.value = true
  busy.value = true
  lastVersion=version
  retryRead.value=false
  error.value = ''
  saved.value = false
  try { replace(await readEdition(version)) }
  catch (e) { fail(e);retryRead.value=true }
  finally { busy.value = false }
}
async function close(done: () => void) {
  if (busy.value || !await confirmDiscard(dirty.value)) return
  workspace.value = undefined
  items.value = []
  title.value = baseline.value = ''
  intent = undefined
  done()
}
function append() {
  items.value.push({code:'', skill:'', dimension:'VOCABULARY',level:'A1',stem:'',
    options:[{optionId:'a',label:''},{optionId:'b',label:''}], correctOption:'',
    explanation:{'zh-CN':'','en-US':''}})
  index.value = items.value.length - 1
}
function remove() {
  items.value.splice(index.value,1)
  index.value = Math.max(0,index.value - 1)
}
function options(change: number) {
  const q = item.value
  if (!q) return
  const next = [...q.options]
  if (change < 0) {
    let id = next.length + 1
    while (next.some(o=>o.optionId === 'opt'+id)) id++
    next.push({optionId:'opt'+id,label:''})
  } else {
    if (next.splice(change,1)[0]?.optionId === q.correctOption) q.correctOption = ''
  }
  if (next.length >= 2 && next.length <= 32)
    q.options = [next[0]!,next[1]!,...next.slice(2)]
}
async function create() {
  if (!workspace.value || !await confirmDiscard(dirty.value)) return
  replace({...workspace.value,selected:undefined})
  saved.value = false
  error.value = ''
  append()
}
async function importFile() {
  const input = file.value
  if (!input?.files?.length || busy.value) return
  const selectedFile = input.files[0]!
  input.value = ''
  if (!await confirmDiscard(dirty.value)) return
  busy.value = true
  saved.value = false
  error.value = ''
  try {
    if (selectedFile.size > 2 * 1024 * 1024) throw new Error()
    const next = parseEdition(await selectedFile.text())
    title.value = next.title
    items.value = [...next.items]
    index.value = 0
  } catch { error.value = 'invalid' }
  finally { busy.value = false }
}
function download() {
  const url = URL.createObjectURL(new Blob([payload.value],{type:'application/json'}))
  const a = document.createElement('a')
  a.href = url
  a.download = 'placement-local-' + (selected.value?.version ?? 'draft') + '.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
async function send(action: Action) {
  if (!workspace.value || busy.value) return
  saved.value = false
  error.value = ''
  const command: PlacementEditionCommand = { action, version:selected.value?.version ?? 0,
    expectedRevision: workspace.value.revision }
  if (action === 'SAVE') {
    if (!title.value.trim() || !validItems(items.value)) { error.value = 'invalid'; return }
    command.items = items.value
    command.source = 'LOCAL_SYNTHETIC'
    command.title = title.value.trim()
  } else if (!actions.value.includes(action)) return
  if (['PUBLISH','WITHDRAW','ROLLBACK'].includes(action)) {
    try { await ElMessageBox.confirm(t('confirm',{action:t(action)}), t('title'), { type:'warning' }) }
    catch { return }
  }
  busy.value = true
  try {
    const fingerprint = JSON.stringify(command)
    if (intent?.fingerprint !== fingerprint) intent = {fingerprint,key:crypto.randomUUID()}
    const receipt = await changeEdition(command,intent.key)
    const view = await readEdition(receipt.version)
    if (view.revision !== receipt.revision || view.activeVersion !== receipt.activeVersion ||
        view.selected?.status !== receipt.status) { error.value='conflict'; return }
    replace(view)
    saved.value = true
  } catch (e) { fail(e) }
  finally { busy.value = false }
}
</script>

<template>
  <el-button data-placement-open @click="load()">{{ t('open') }}</el-button>
  <el-dialog v-model="visible" :title="t('title')" width="min(94vw, 65rem)" top="4vh"
    :before-close="close" :close-on-click-modal="false" append-to-body destroy-on-close>
    <section v-loading="busy" class="bank" data-placement-bank>
      <el-alert v-if="error" data-placement-error :data-placement-issue="error" type="error" :closable="false"
        :title="error==='limited'?previewCopy.limited:t(error)" show-icon>
        <el-button v-if="retryRead" data-placement-retry :loading="busy" @click="load(lastVersion)">{{ previewCopy.retry }}</el-button>
      </el-alert>
      <el-alert v-else-if="saved && !dirty" type="success" :closable="false" :title="t('done')+' · v'+selected?.version" show-icon />
      <el-alert v-else type="info" :closable="false" :title="t('notice')" show-icon />
      <el-button v-if="error" :disabled="busy" @click="load()">{{ t('retry') }}</el-button>
      <template v-if="workspace">
        <el-space wrap>
          <el-tag>{{ t('active') }} · {{ workspace.activeVersion ? 'v'+workspace.activeVersion : t('legacy') }}</el-tag>
          <el-select v-if="workspace.editions.length" class="versions" :model-value="selected?.version"
            :placeholder="t('version')" :aria-label="t('version')" @change="load">
            <el-option v-for="v of workspace.editions" :key="v.version" :value="v.version"
              :label="'v'+v.version+' · '+t(v.status)+' · '+v.title" />
          </el-select>
          <el-button v-if="edit" @click="create">{{ t('new') }}</el-button>
          <input ref="file" hidden type="file" accept=".json" @change="importFile" />
          <el-button v-if="edit" @click="file?.click()">{{ t('load') }}</el-button>
          <el-button v-if="items.length && edit" @click="download">{{ t('copy') }}</el-button>
        </el-space>
        <el-empty v-if="!items.length" :description="t('empty')" />
        <div v-else-if="item">
          <el-form label-position="top" :disabled="busy" @submit.prevent>
          <el-form-item :label="t('name')">
            <el-input v-model="title" :readonly="!edit" maxlength="160" />
          </el-form-item>
          <el-space wrap>
            <el-tag v-for="(group,i) of groups" :key="group" type="info">{{ t(group) }} · {{ counts[i] }}</el-tag>
            <el-button v-if="edit" :disabled="items.length>=100" @click="append">{{ t('add') }}</el-button>
            <el-button v-if="edit" :disabled="items.length<=1" @click="remove">{{ t('remove') }}</el-button>
          </el-space>
          <p v-if="!coverage">{{ t('coverage') }}</p>
          <el-form-item :label="t('question')">
            <el-select v-model="index">
              <el-option v-for="(row,i) of items" :key="i" :value="i"
                :label="(i+1)+' / '+items.length+' · '+t(row.dimension)+' · '+row.stem.slice(0,60)" />
            </el-select>
          </el-form-item>
          </el-form>
          <el-button :disabled="busy" data-placement-preview @click="preview=!preview">{{ preview?previewCopy.back:previewCopy.preview }}</el-button>
          <EditorialTrial v-if="preview && trialQuestion" :key="index" :draft="trialQuestion"
            :disabled="!item.stem.trim() || trialQuestion.answerIndex<0 || item.options.some(o=>!o.label.trim())"/>
          <el-form v-else :disabled="!edit || busy" label-position="top" @submit.prevent>
            <div class="fields">
              <el-form-item :label="t('code')"><el-input v-model="item.code" maxlength="64" /></el-form-item>
              <el-form-item :label="t('level')"><el-select v-model="item.level">
                <el-option v-for="level in ['A1','A2','B1','B2','C1','C2']" :key="level" :value="level" />
              </el-select></el-form-item>
              <el-form-item :label="t('dimension')"><el-select v-model="item.dimension">
                <el-option v-for="d of groups" :key="d" :value="d" :label="t(d)" />
              </el-select></el-form-item>
              <el-form-item :label="t('skill')"><el-input v-model="item.skill" maxlength="120" /></el-form-item>
              <el-form-item :label="t('goal')"><el-input :model-value="item.goalCode" maxlength="64"
                @update:model-value="(v:string)=>{if(v.trim()) item!.goalCode=v.trim();else delete item!.goalCode}" /></el-form-item>
            </div>
            <el-form-item :label="t('stem')">
              <el-input type="textarea" v-model="item.stem" :autosize="{minRows:2,maxRows:5}" maxlength="4096" />
            </el-form-item>
            <div>{{ t('options') }}</div>
            <div v-for="(option,i) of item.options" :key="option.optionId" class="option">
              <el-radio v-model="item.correctOption" :value="option.optionId">{{ option.optionId }}</el-radio>
              <el-input v-model="option.label" :aria-label="option.optionId" maxlength="512"/>
              <el-button v-if="edit" :disabled="item.options.length<=2" @click="options(i)">{{ t('minus') }}</el-button>
            </div>
            <el-button v-if="edit" :disabled="item.options.length>=32" @click="options(-1)">{{ t('plus') }}</el-button>
            <div class="fields">
              <el-form-item :label="t('zh')"><el-input v-model="item.explanation['zh-CN']" type="textarea" maxlength="1000" /></el-form-item>
              <el-form-item :label="t('en')"><el-input v-model="item.explanation['en-US']" type="textarea" maxlength="1000" /></el-form-item>
            </div>
          </el-form>
        </div>
      </template>
    </section>
    <template #footer>
      <el-space wrap>
        <el-button v-if="dirty" :disabled="busy" @click="load(selected?.version)">{{ t('discard') }}</el-button>
        <el-button v-if="edit && dirty" type="primary" :loading="busy" @click="send('SAVE')">{{ t('save') }}</el-button>
        <el-button v-for="action of actions" :key="action" :loading="busy" :disabled="action==='SUBMIT' && !coverage"
          :type="action==='REJECT'||action==='WITHDRAW'?'danger':'primary'" @click="send(action)">{{ t(action) }}</el-button>
      </el-space>
    </template>
  </el-dialog>
</template>

<style scoped>
.bank { display:grid; gap:var(--el-dialog-padding-primary); max-height:65vh; overflow:auto; overflow-wrap:anywhere; }
.bank > * { min-width:0; }
.versions { width:min(22rem,70vw); }
.fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr)); column-gap:var(--el-dialog-padding-primary); }
.option { display:flex; align-items:center; gap:var(--el-dialog-padding-primary); margin-block:var(--el-dialog-padding-primary); }
</style>
