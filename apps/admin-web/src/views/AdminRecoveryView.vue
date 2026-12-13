<script setup lang="ts">
import { ui } from "../platform/experience";
import RecoveryActivity from '../components/RecoveryActivity.vue'
import AdminPageIntro from "../components/AdminPageIntro.vue";
import { onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { AdminApiError } from "../api/client";
import {
  approveRecovery,
  readRecovery,
  requestKey,
  executeRecovery,
  listAllUnfinishedSagaIds,
  rejectRecovery,
  requestRecovery,
  type RecoveryView,
} from "../api/recovery";
import { useAdminStore } from "../stores/admin";

type ViewState = "loading" | "ready" | "empty" | "permission" | "error";

const session = useAdminStore();
const state = ref<ViewState>("loading");
const lastError = ref<string | null>(null);
const current = ref<RecoveryView | null>(null);
const sagas = ref<string[]>([]);
const subjectType = ref("TICKET");
const subjectId = ref("");
const action = ref("REOPEN");
const reason = ref("");
const busy = ref(false);
const executionNotice = ref("");
function supported(row: RecoveryView) {
  return row.subjectType?.trim().toUpperCase() === "TICKET" && row.action?.trim().toUpperCase() === "REOPEN";
}
const reference = ref("");
let pending: { key:string; fingerprint:string }|undefined;
function lastKey() { return 'recovery.last.'+session.principal?.subject }
function remember() {
  if(!current.value) return;
  reference.value=current.value.recoveryId;
  try {
    sessionStorage.setItem(lastKey(),reference.value)
    if(window.location.search)window.history.replaceState(window.history.state,'',window.location.pathname)
    const cache='recovery.ids.'+session.principal?.subject
    const list:unknown=JSON.parse(sessionStorage.getItem(cache)??'[]')
    const ids=[...new Set([reference.value,...(Array.isArray(list)?list:[])])].slice(0,4)
    sessionStorage.setItem(cache,JSON.stringify(ids))
  } catch { /* keep the current view */ }
}
const lookupError=ref('')
const revision=ref(0)
function selectRecovery(id:string) { reference.value=id;void lookup() }
function clearLookup(){
  reference.value='';lookupError.value=''
  window.history.replaceState(window.history.state,'',window.location.pathname)
}
function stateLabel(status:string|null){
  const labels:Record<string,string>={REQUESTED:'待独立复核',APPROVED:'已批准，等待执行',REJECTED:'已驳回',EXECUTED:'已执行',FAILED:'执行失败'}
  return labels[status??'']??'请重新查询'
}
async function lookup() {
  if(!session.can("admin.recovery.read")||busy.value||!reference.value.trim())return;
  busy.value=true;
  const person=session.principal?.subject;
  lookupError.value=""
  try {
    const row=await readRecovery(reference.value.trim())
    if(person!==session.principal?.subject)return
    executionNotice.value="";current.value=row;remember();lastError.value=null;state.value='ready'
  }catch{
    lookupError.value="无法核实这份申请。已保留上次的结果，请检查单号和当前权限。"
  }finally{busy.value=false}
}
function allowed(kind:'approve'|'reject'|'execute'){
  const row=current.value
  if(!row || !session.can('admin.recovery.command'))return false
  if(kind!=='reject' && !supported(row)) return false
  if(kind==='execute')return row.status==='APPROVED' && session.can('support.ticket.manage') && !executionNotice.value
  return row.status==='REQUESTED' && !!session.principal?.subject && row.requestedBy!==session.principal.subject
}

function text(value: unknown, fallback = "—"): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}
function stateFrom(error: unknown): ViewState {
  return error instanceof AdminApiError && error.status === 403
    ? "permission"
    : "error";
}

async function load(): Promise<void> {
  if (!session.can("admin.recovery.read")) {
    sagas.value = [];
    state.value = "permission";
    lastError.value = "当前会话没有恢复读取权限。";
    return;
  }
  state.value = "loading";
  lastError.value = null;
  sagas.value = [];
  try {
    const ids = await listAllUnfinishedSagaIds();
    sagas.value = ids;
    state.value = current.value || ids.length ? "ready" : "empty";
  } catch (error) {
    sagas.value = [];
    state.value = stateFrom(error);
    lastError.value =
      error instanceof Error ? error.message : "恢复列表读取失败。";
  }
}

async function request(): Promise<void> {
  if (!session.can("admin.recovery.request")) {
    state.value = "permission";
    lastError.value = "当前会话没有恢复申请权限。";
    return;
  }
  if (
    !subjectId.value.trim() ||
    !reason.value.trim() ||
    !action.value.trim() ||
    !subjectType.value.trim() ||
    busy.value
  ) {
    ElMessage.error("请填写恢复对象、动作和原因。");
    return;
  }
  const input = {
    subjectType:subjectType.value.trim(),subjectId:subjectId.value.trim(),
    action:action.value.trim(),reason:reason.value.trim(),
  }
  if(input.subjectType!=="TICKET" || input.action!=="REOPEN"){
    ElMessage.error(ui("recoveryFlow.unsupported"))
    return
  }
  const fingerprint=JSON.stringify(input)
  const person=session.principal?.subject
  busy.value=true
  lastError.value=null
  try {
    const ok=await ElMessageBox.confirm(
      [input.subjectType,input.subjectId,input.action,input.reason].join(' · '),
      "核对恢复申请",{confirmButtonText:"提交独立复核",cancelButtonText:"取消"}
    ).then(()=>true,()=>false)
    if(!ok || !person || person!==session.principal?.subject)return
    if(!pending || pending.fingerprint!==fingerprint)pending={key:requestKey(),fingerprint}
    executionNotice.value=""
    current.value=await requestRecovery(input,pending.key)
    if(!current.value)throw new Error("申请结果待核实，请使用原内容重新查询。")
    pending=undefined
    remember()
    revision.value++
    ElMessage.success("恢复申请已提交，审批必须换人。");
    await load();
  } catch (error) {
    state.value = stateFrom(error);
    lastError.value = error instanceof Error ? error.message : "恢复申请失败。";
  } finally {
    busy.value = false;
  }
}

async function decide(kind: "approve" | "reject" | "execute"): Promise<void> {
  const id = current.value?.recoveryId;
  if (!id || busy.value || !allowed(kind)) return;
  if (!session.can("admin.recovery.command")) {
    state.value = "permission";
    lastError.value = "当前会话没有恢复命令权限。";
    return;
  }
  try {
    await ElMessageBox.confirm(
      kind === "approve"
        ? "确认以第二人身份批准？申请人自己不能批。"
        : kind === "reject"
          ? "确认驳回该恢复申请？"
          : "确认执行已批准的恢复并记录回执？",
      "恢复双人确认",
      { type: "warning", confirmButtonText: "确认", cancelButtonText: "取消" },
    );
  } catch {
    return;
  }
  if (busy.value || id !== current.value?.recoveryId || !allowed(kind)) return;
  busy.value = true;
  lastError.value = null;
  const actor = session.principal?.subject;
  try {
    current.value =
      kind === "approve"
        ? await approveRecovery(id)
        : kind === "reject"
          ? await rejectRecovery(id, reason.value.trim())
          : await executeRecovery(id);
    if (!current.value || (kind === "execute" && current.value.status !== "EXECUTED")) throw new Error("RECOVERY_UNCONFIRMED");
    revision.value++
    ElMessage.success("恢复命令已提交。");
    await load();
  } catch (error) {
    if (kind === "execute" && actor && actor === session.principal?.subject) {
      const details = error instanceof AdminApiError ? error.details as { code?: string } | null : null;
      const deferred = details?.code === "RECOVERY_EFFECT_DEFERRED" || (error instanceof AdminApiError && error.status === 429);
      executionNotice.value = ui(deferred ? "recoveryFlow.later" : "recoveryFlow.unknown");
      const refreshed = await readRecovery(id).catch(() => null);
      if (actor !== session.principal?.subject) return;
      if (refreshed) {
        current.value = refreshed;
        if (refreshed.status !== "APPROVED") executionNotice.value = "";
      }
      revision.value++;
      return;
    }
    state.value = stateFrom(error);
    lastError.value = error instanceof Error ? error.message : "恢复命令失败。";
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  await load();
  try { reference.value=new URLSearchParams(window.location.search).get('id')??sessionStorage.getItem(lastKey())??"" }catch{ /* optional local UI hint */ }
  if(reference.value && state.value!=='permission')await lookup();
});
</script>

<template>
  <div class="view-stack">
    <div class="recovery-page">
    <AdminPageIntro
      ><el-button :loading="state === 'loading'" @click="load">{{
        ui("refresh")
      }}</el-button></AdminPageIntro
    >
    <RecoveryActivity :key="revision" inline @select="selectRecovery" />
    <section class="r5-panel r5-controls" v-if="session.can('admin.recovery.read')">
      <label>申请单号 <input data-recovery-reference v-model.trim="reference" class="recovery-ref" maxlength="36" :disabled="busy" /></label>
      <button type="button" class="r5-control" :disabled="busy||!reference" @click="lookup">查询原申请</button>
      <button class="r5-control alt" :disabled="busy" @click="clearLookup">清空查询</button>
      <p v-if="lookupError" role="alert">{{ lookupError }}</p>
      <button type="button" class="r5-control alt" v-if="state==='error'" @click="load">返回工作台</button>
    </section>
    <el-card v-if="state === 'loading'"
      ><el-skeleton :rows="4" animated
    /></el-card>
    <el-alert
      v-else-if="state === 'permission'"
      :title="lastError ?? ui('unavailable')"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="state === 'error'"
      :title="lastError ?? ui('unavailable')"
      type="error"
      :closable="false"
      show-icon
    />
    <template v-else>
      <el-card v-if="session.can('admin.recovery.request')" shadow="never" class="recovery-apply">
        <template #header><span>申请恢复</span></template>
        <p>{{ ui("recoveryFlow.hint") }}</p>
        <el-form label-position="top">
          <el-row :gutter="16">
            <el-col :xs="24" :md="6"
              ><el-form-item label="对象类型"
                ><el-input v-model="subjectType" readonly /></el-form-item
            ></el-col>
            <el-col :xs="24" :md="6"
              ><el-form-item label="对象标识"
                ><el-input
                  v-model="subjectId"
                  :placeholder="ui('recoveryFlow.ticket')" /></el-form-item
            ></el-col>
            <el-col :xs="24" :md="6"
              ><el-form-item label="动作"
                ><el-input v-model="action" readonly /></el-form-item
            ></el-col>
            <el-col :xs="24" :md="6"
              ><el-form-item label="原因"
                ><el-input v-model="reason" /></el-form-item
            ></el-col>
          </el-row>
          <el-button
            type="primary"
            :loading="busy"
            :disabled="!session.can('admin.recovery.request')"
            @click="request"
            >提交恢复申请</el-button
          >
        </el-form>
      </el-card>
      <el-card shadow="never" class="recovery-current">
        <template #header><span>当前恢复</span></template>
        <p v-if="!current">暂无选中的恢复申请；提交后在此审批执行。</p>
        <dl v-else data-recovery-detail>
          <p class="r5-notice" v-if="current.requestedBy===session.principal?.subject && current.status==='REQUESTED'">申请已提交，等待另一位有权人员复核。</p>
          <div class="detail-row">
            <dt>单号</dt>
            <dd>{{ current.recoveryId }}</dd>
          </div>
          <div class="detail-row">
            <dt>状态</dt>
            <dd>{{ stateLabel(current.status) }}</dd>
          </div>
          <div class="detail-row">
            <dt>申请人</dt>
            <dd>{{ current.requestedBy===session.principal?.subject?'我':'申请人（独立复核）' }}</dd>
          </div>
          <div class="detail-row">
            <dt>批准人</dt>
            <dd>{{ text(current.approvedBy) }}</dd>
          </div>
          <div v-if="current.effectDetail" class="detail-row">
            <dt>执行结果</dt>
            <dd>{{ text(current.effectDetail) }}</dd>
          </div>
        </dl>
        <template v-if="current">
          <p v-if="!supported(current)" role="alert">{{ ui("recoveryFlow.unsupported") }}</p>
          <p v-else-if="current.status==='FAILED'" role="alert">{{ ui("recoveryFlow.refused") }}</p>
          <p v-else-if="current.status==='APPROVED' && !session.can('support.ticket.manage')">{{ ui("recoveryFlow.permission") }}</p>
          <p v-if="executionNotice" role="alert">{{ executionNotice }}
            <el-button :disabled="busy" @click="selectRecovery(current.recoveryId)">{{ ui("recoveryFlow.refresh") }}</el-button>
          </p>
        </template>
        <div class="recovery-actions"><el-space v-if="current">
          <el-button
            type="success"
            plain
            :loading="busy"
            :disabled="!allowed('approve')"
            @click="decide('approve')"
            >批准（换人）</el-button
          >
          <el-button
            type="danger"
            plain
            :loading="busy"
            :disabled="!allowed('reject')"
            @click="decide('reject')"
            >驳回</el-button
          >
          <el-button
            type="warning"
            plain
            :loading="busy"
            :disabled="!allowed('execute')"
            @click="decide('execute')"
            >执行</el-button
          >
        </el-space></div>
      </el-card>
      <el-card shadow="never" class="recovery-list">
        <template #header><span>待恢复业务流程</span></template>
        <p v-if="!sagas.length" class="muted">暂无待恢复业务流程。</p>
        <ul v-else>
          <li v-for="id in sagas" :key="id">{{ id }}</li>
        </ul>
      </el-card>
    </template>
    </div>
  </div>
</template>

<style scoped>
.recovery-ref { min-height:46px; width:min(350px,70vw); background:var(--r5-canvas); color:var(--r5-ink); padding:8px; border-radius:12px; border:1px solid var(--r5-line); }
</style>
