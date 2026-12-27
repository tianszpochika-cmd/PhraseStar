<script setup lang="ts">
import { useListView } from "../platform/list-view";
import { ui } from "../platform/experience";
import AdminPageIntro from "../components/AdminPageIntro.vue";
import { defineAsyncComponent, onMounted, ref } from "vue";
import { AdminApiError } from "../api/client";
import { ElMessage, ElMessageBox } from "element-plus";
import type { SupportConversation } from "@englishflow/contracts";
import {
  getB18SupportTicket,
  listB18SupportTickets,
  prepareSupportTransition,
  readSupportConversation,
  replyToSupportTicket,
  transitionSupportTicket,
  type SupportTransitionAction,
} from "../api/b18-operations";
import { useAdminStore } from "../stores/admin";
import { adminI18n } from "../platform/v2-foundation";

type Row = Record<string, unknown>;
type ViewState =
  "loading" | "ready" | "empty" | "permission" | "recovery" | "error";

const session = useAdminStore();
const LocalTicketFiles = import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORT_FILES === "1"
  && typeof window !== "undefined" && window.location.hostname === "127.0.0.1"
  ? defineAsyncComponent(() => import("../components/LocalTicketFiles.vue")) : null;
const rows = ref<Row[]>([]);
const { query, page, pageSize, filtered, visible } = useListView(rows, [
  "ticketId",
  "categoryCode",
  "priority",
  "state",
  "categoryLabel",
  "priorityLabel",
  "stateLabel",
  "slaLabel",
]);
const state = ref<ViewState>("loading");
const lastError = ref<string | null>(null);
const detailOpen = ref(false);
const detailState = ref<"loading" | "ready" | "error">("loading");
const detail = ref<Row | null>(null);
const conversation = ref<SupportConversation | null>(null);
const conversationFailed = ref(false);
const reply = ref("");
const replying = ref(false);
let replyKey = "";
let replyText = "";
let detailRequest = 0;

const categories: Record<string, string> = {
  ACCOUNT_SECURITY: "账号安全", LEARNING_SYNC: "学习同步",
  MEDIA_DEVICE: "媒体设备", ENTITLEMENT_ORDER: "订单权益",
  PRIVACY: "隐私", OTHER: "其他",
  CONTENT_CORRECTION: "内容纠错",
  ACCOUNT_ACCESS: "账号访问",
  BILLING: "账单权益",
  LEARNING_DATA: "学习数据",
  PRIVACY_REQUEST: "隐私请求",
  TECHNICAL: "使用问题",
  LEGACY_UNMAPPED: "历史分类",
};
const priorities: Record<string, string> = {
  LOW: "低", NORMAL: "普通", HIGH: "高", URGENT: "紧急",
};
const states: Record<string, string> = {
  ASSIGNED: "已接单", WAITING_USER: "待用户补充", WAITING_INTERNAL: "待内部处理",
  REOPENED: "已重开",
  OPEN: "待处理", ACKNOWLEDGED: "已受理", IN_PROGRESS: "处理中",
  WAITING_CUSTOMER: "待用户补充", RESOLVED: "已解决", CLOSED: "已关闭",
};
const slaStates: Record<string, string> = {
  ON_TRACK: "正常", AT_RISK: "临期", BREACHED: "已超时",
  PAUSED: "已暂停", RESOLVED: "已完成",
};

function label(value: unknown, values: Record<string, string>): string {
  return values[String(value)] ?? "历史值待核验";
}

function dateLabel(value: unknown): string {
  if (typeof value !== "string") return "—";
  return adminI18n.formatDate(value, {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Shanghai",
  }) || "—";
}

function detailData(value: unknown): Row | null {
  const data = typeof value === "object" && value !== null && "data" in value
    ? (value as { data?: unknown }).data : value;
  return typeof data === "object" && data !== null && !Array.isArray(data)
    ? data as Row : null;
}

async function openDetail(row: Row): Promise<void> {
  const ticketId = row.ticketId;
  if (typeof ticketId !== "string" || !ticketId.trim()) return;
  const request = ++detailRequest;
  detail.value = null;
  conversation.value = null;
  conversationFailed.value = false;
  reply.value = "";
  detailState.value = "loading";
  detailOpen.value = true;
  try {
    // A text ticket's messages come with its current state, so the list row needs no second read.
    const result = row.workflowVersion === "TEXT_V1" ? row : detailData(await getB18SupportTicket(ticketId));
    if (!result || result.ticketId !== ticketId) throw new Error("INVALID_SUPPORT_DETAIL");
    if (request === detailRequest && detailOpen.value) {
      detail.value = result;
      detailState.value = "ready";
      if (result.workflowVersion === "TEXT_V1") await openConversation(ticketId, request);
    }
  } catch {
    if (request === detailRequest && detailOpen.value) detailState.value = "error";
  }
}

async function openConversation(ticketId: string, request = detailRequest): Promise<void> {
  try {
    const next = await readSupportConversation(ticketId);
    if (request === detailRequest) showConversation(next);
  } catch {
    if (request === detailRequest) conversationFailed.value = true;
  }
}

function showConversation(next: SupportConversation): void {
  conversation.value = next;
  conversationFailed.value = false;
  updateTicket({ ticketId: next.ticketId, state: next.state, version: next.version });
}

/** Shows a ticket's new facts in the list and in the open dialog without reading everything again. */
function updateTicket(changed: Row): void {
  rows.value = rows.value.map((row) => row.ticketId === changed.ticketId ? labelled({ ...row, ...changed }) : row);
  if (detail.value?.ticketId === changed.ticketId) detail.value = { ...detail.value, ...changed };
}

async function sendReply(): Promise<void> {
  const text = reply.value.trim();
  const ticketId = conversation.value?.ticketId;
  if (!text || !ticketId || replying.value) return;
  if (text !== replyText) { replyText = text; replyKey = `support-reply-${crypto.randomUUID()}`; }
  const request = detailRequest;
  replying.value = true;
  try {
    const next = await replyToSupportTicket(ticketId, text, replyKey);
    replyText = "";
    ElMessage.success("已回复");
    if (request !== detailRequest) return;
    reply.value = "";
    showConversation(next);
  } catch (error) {
    ElMessage.error(error instanceof AdminApiError && error.status === 409
      ? "工单状态已变化，请重新打开后再回复。" : "回复没有发送成功，内容还在，请重试。");
  } finally {
    replying.value = false;
  }
}

function unwrapRows(value: unknown): Row[] {
  const source =
    typeof value === "object" && value !== null && "data" in value
      ? (value as { data?: unknown }).data
      : value;
  if (Array.isArray(source))
    return source.filter(
      (item): item is Row => typeof item === "object" && item !== null,
    );
  if (
    typeof source === "object" &&
    source !== null &&
    Array.isArray((source as { items?: unknown }).items)
  )
    return (source as { items: unknown[] }).items.filter(
      (item): item is Row => typeof item === "object" && item !== null,
    );
  return [];
}
function stateFrom(error: unknown): ViewState {
  return error instanceof AdminApiError && error.status === 403
    ? "permission"
    : error instanceof AdminApiError && error.status === 409
      ? "recovery"
      : "error";
}

function labelled(row: Row): Row {
  return {
    ...row,
    categoryLabel: label(row.categoryCode, categories),
    priorityLabel: label(row.priority, priorities),
    stateLabel: label(row.state, states),
    slaLabel: label(row.slaState, slaStates),
  };
}

const next = ref<string | null>(null);
let listVersion = 0;
async function load(more = false): Promise<void> {
  const version = ++listVersion;
  const cursor = more === true ? next.value : null;
  if (!cursor) {
    next.value = null;
    rows.value = [];
    page.value = 1;
  }
  if (!session.can("admin.support.read") || !session.can("support.ticket.read")) {
    state.value = "permission";
    lastError.value = "当前会话没有客服读取权限。";
    return;
  }
  state.value = "loading";
  lastError.value = null;
  try {
    const result = await listB18SupportTickets(cursor);
    if (listVersion !== version) return;
    const meta = (result as { meta?: Row })?.meta;
    const after = meta?.hasMore === true ? String(meta.nextCursor ?? "") : null;
    if (after !== null && (!after || after === cursor)) throw new Error("SUPPORT_CURSOR_INVALID");
    next.value = after;
    const batch = unwrapRows(result).map(labelled);
    rows.value = rows.value.concat(batch);
    state.value = rows.value.length ? "ready" : "empty";
  } catch (error) {
    if (listVersion !== version) return;
    state.value = stateFrom(error);
    lastError.value =
      error instanceof AdminApiError && error.status >= 500
        ? "客服工单暂时不可用，请刷新重试。"
        : error instanceof Error ? error.message : "客服工单读取失败。";
  }
}


const actionBusy = ref(false);

const actionsForState: Record<string, SupportTransitionAction[]> = {
  OPEN: ["ACKNOWLEDGE", "START"],
  ACKNOWLEDGED: ["START", "WAIT_CUSTOMER"],
  IN_PROGRESS: ["WAIT_CUSTOMER", "RESOLVE"],
  WAITING_CUSTOMER: ["START", "RESOLVE"],
  RESOLVED: ["CLOSE", "REOPEN"],
  CLOSED: ["REOPEN"],
};

const actionLabels: Record<string, string> = {
  ACKNOWLEDGE: "受理",
  START: "开始处理",
  WAIT_CUSTOMER: "待用户补充",
  RESOLVE: "标记已解决",
  CLOSE: "关闭",
  REOPEN: "重开",
};

function availableActions(row: Row | null): SupportTransitionAction[] {
  if (!row || row.actionable !== true) return [];
  // P3-2: buttons only for operators who can actually transition tickets.
  if (!session.can("support.ticket.manage")) return [];
  return actionsForState[String(row.state)] ?? [];
}

async function act(action: SupportTransitionAction): Promise<void> {
  if (!detail.value || actionBusy.value) return;
  const ticketId = String(detail.value.ticketId ?? "");
  if (!ticketId) return;
  if (!session.can("support.ticket.manage")) {
    ElMessage.error("当前会话没有工单处理权限（support.ticket.manage）。");
    return;
  }
  actionBusy.value = true;
  try {
    let token: string | undefined;
    if (action === "RESOLVE" || action === "CLOSE") {
      await ElMessageBox.confirm(
        action === "CLOSE" ? "关闭后双方都不能再回复，需要时可以重开。" : "学员会看到工单已解决，补充说明后会重新处理。",
        `${actionLabels[action]}？`,
        { type: "warning", confirmButtonText: "确认", cancelButtonText: "返回" },
      );
      const prepared = await prepareSupportTransition(ticketId, action);
      token = prepared.token;
      if (!token) throw new Error("SUPPORT_CONFIRMATION_MISSING");
    }
    const request = detailRequest;
    const changed = detailData(await transitionSupportTicket(ticketId, action, token));
    ElMessage.success(`操作已完成：${actionLabels[action] ?? action}`);
    if (changed?.ticketId === ticketId) updateTicket(changed);
    if (changed?.workflowVersion === "TEXT_V1") await openConversation(ticketId, request);
  } catch (error) {
    if (error === "cancel") return;
    const status = error instanceof AdminApiError ? error.status : 0;
    ElMessage.error(status === 409 ? "工单状态已变化，请刷新后再操作。"
      : status === 429 ? "操作太频繁，请稍后再试。" : "操作没有完成，请重试。");
    if (error instanceof AdminApiError && error.status === 409) state.value = "recovery";
  } finally {
    actionBusy.value = false;
  }
}

onMounted(() => {
  void load();
});
</script>

<template>
  <div class="view-stack b18-support">
    <div class="support-page">
    <AdminPageIntro
      ><el-button :loading="state === 'loading'" @click="load()"
        >刷新</el-button
      ></AdminPageIntro
    >
    <el-alert
      v-if="state === 'permission'"
      title="当前会话没有客服权限"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="state === 'recovery'"
      title="工单状态已变化，请刷新。"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="state === 'error'"
      :title="lastError ?? '客服数据暂时不可用'"
      type="error"
      :closable="false"
      show-icon
    />
    <el-alert
      title="点开工单可以查看问题、回复学员并更新状态。没有保存问题内容的历史工单只能查看。"
      type="info"
      :closable="false"
      show-icon
    />
    <el-card shadow="never" class="support-list"
      ><div class="list-toolbar">
        <el-input
          v-model="query"
          clearable
          :placeholder="ui('filter')"
          :aria-label="ui('filter')"
        /><span v-if="state === 'ready' || state === 'empty'" class="list-count">{{
          ui("total", { count: rows.length })
        }}</span>
      </div>
      <template #header><div class="card-header"><span>客服工单</span><el-tag>{{ rows.length }} 条</el-tag></div></template>
      <el-skeleton v-if="state === 'loading'" :rows="4" animated />
      <el-table v-else-if="filtered.length && state === 'ready'" :data="visible" stripe>
        <el-table-column label="工单引用" min-width="300">
          <template #default="scope">
            <el-button type="primary" link :aria-label="`查看详情 ${scope.row.ticketId}`" @click="openDetail(scope.row)">
              {{ scope.row.ticketId }}
            </el-button>
          </template>
        </el-table-column>
        <el-table-column label="记录类型" width="112">
          <template #default="scope">{{ scope.row.workflowVersion === "TEXT_V1" ? "文字工单" : "历史工单" }}</template>
        </el-table-column>
        <el-table-column label="分类" width="140">
          <template #default="scope">{{ label(scope.row.categoryCode, categories) }}</template>
        </el-table-column>
        <el-table-column label="优先级" width="100">
          <template #default="scope">{{ label(scope.row.priority, priorities) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="130">
          <template #default="scope">{{ label(scope.row.state, states) }}</template>
        </el-table-column>
        <el-table-column label="时效" width="120">
          <template #default="scope">{{ label(scope.row.slaState, slaStates) }}</template>
        </el-table-column>
        <el-table-column label="可处理" width="120">
          <template #default="scope">
            <el-tag v-if="scope.row.actionable === true" type="success" effect="plain">可处理</el-tag>
            <el-tooltip v-else :content="String(scope.row.unavailableReason || '历史工单没有保存问题内容，不能处理。')" placement="top">
              <el-tag type="info" effect="plain">仅查看</el-tag>
            </el-tooltip>
          </template>
        </el-table-column>
      </el-table>
      <el-empty
        v-else-if="state === 'ready' || state === 'empty'"
        :description="state === 'empty' ? '暂无工单' : '没有匹配的工单'" /><el-button v-else @click="load()">{{
        ui("retry")
      }}</el-button>
      <el-button v-if="next && state === 'ready'" @click="load(true)">{{ ui("paging.loadMore") }}</el-button>
      <div
        v-if="state === 'ready' && filtered.length > pageSize"
        class="list-footer"
      >
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="filtered.length"
          layout="prev, pager, next"
        /></div
    ></el-card>
    <el-dialog v-model="detailOpen" title="工单详情" width="min(640px, calc(100vw - 32px))" @closed="detailRequest++">
      <el-skeleton v-if="detailState === 'loading'" :rows="5" animated />
      <el-alert v-else-if="detailState === 'error'" title="详情暂时不可用，请返回列表重试。" type="error" :closable="false" show-icon />
      <div v-else-if="detail" class="support-detail">
        <dl>
          <div class="detail-row"><dt>工单引用</dt><dd>{{ detail.ticketId }}</dd></div>
          <div class="detail-row"><dt>分类</dt><dd>{{ label(detail.categoryCode, categories) }}</dd></div>
          <div class="detail-row"><dt>优先级</dt><dd>{{ label(detail.priority, priorities) }}</dd></div>
          <div class="detail-row"><dt>状态</dt><dd>{{ label(detail.state, states) }}</dd></div>
          <div class="detail-row"><dt>时效</dt><dd>{{ label(detail.slaState, slaStates) }}</dd></div>
          <div class="detail-row"><dt>截止时间</dt><dd>{{ dateLabel(detail.slaDueAt) }}</dd></div>
        </dl>
        <p v-if="detail.actionable !== true">{{ detail.unavailableReason || "这张历史工单没有保存问题内容，只能查看。" }}</p>
        <p v-else-if="detail.workflowVersion !== 'TEXT_V1'">已核验附件 {{ detail.attachmentCount ?? "若干" }} 个。可按状态推进工单。</p>
        <template v-else>
          <p v-if="conversationFailed" role="alert">暂时读不到问题内容。<el-button link type="primary" @click="openConversation(String(detail.ticketId))">重试</el-button></p>
          <el-skeleton v-else-if="!conversation" :rows="3" animated />
          <template v-else>
            <ol class="support-messages" aria-label="沟通记录">
              <li v-for="item in conversation.messages" :key="item.messageId">
                <strong>{{ item.author === "SUPPORT_AGENT" ? "客服" : "学员" }} <small>{{ dateLabel(item.createdAt) }}</small></strong>
                <span>{{ item.body }}</span>
              </li>
            </ol>
            <LocalTicketFiles v-if="LocalTicketFiles && detailOpen && session.isAuthenticated && session.can('support.ticket.read')"
              :key="conversation.ticketId + session.authGeneration" :ticket-id="conversation.ticketId" />
            <template v-if="conversation.canReply">
              <el-input v-model="reply" type="textarea" :rows="4" maxlength="2000" show-word-limit aria-label="回复学员" placeholder="回复会直接显示给学员，不要填写内部信息。" />
              <div class="support-actions"><el-button type="primary" :loading="replying" :disabled="!reply.trim()" @click="sendReply">发送回复</el-button></div>
            </template>
            <p v-else-if="session.can('support.ticket.manage')">工单已解决或关闭，重开后才能回复。</p>
          </template>
        </template>
        <div v-if="availableActions(detail).length" class="support-actions">
          <el-button
            v-for="action in availableActions(detail)"
            :key="action"
            :loading="actionBusy"
            type="primary"
            plain
            @click="act(action)"
          >{{ actionLabels[action] }}</el-button>
        </div>
      </div>
    </el-dialog>
    </div>
  </div>
</template>

<style scoped>
.support-detail dl { margin: 0; }
.support-detail dl > div { display: grid; grid-template-columns: 80px minmax(0, 1fr); gap: 12px; padding: 11px 0; border-bottom: 1px solid var(--admin-line-subtle); }
.support-detail dt { color: var(--admin-muted); }
.support-detail dd { margin: 0; overflow-wrap: anywhere; }
.support-detail p { margin: 18px 0 0; color: var(--admin-muted); font-size: 13px; }
.support-messages { display: grid; gap: 10px; max-height: 320px; margin: 16px 0; padding: 0; overflow-y: auto; list-style: none; }
.support-messages li { display: grid; gap: 4px; padding: 10px 12px; border: 1px solid var(--admin-line-subtle); border-radius: 8px; }
.support-messages small { color: var(--admin-muted); font-weight: 400; }
.support-messages span { white-space: pre-wrap; overflow-wrap: anywhere; }
.support-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
</style>
