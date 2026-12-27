<script setup lang="ts">
import { learnerI18n } from '../platform/v2-foundation'
import ExperienceHeader from '../components/ExperienceHeader.vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useSessionStore } from '../stores/session'
import { localTicketCopy } from '@englishflow/i18n/local-ticket'
import { replyTicket } from '../../../../packages/domain/src/local-ticket-replies'
import { supportTextCopy } from '@englishflow/i18n/support-text'
import { useLearningUi } from '../platform/learning-ui'
import {
  getSupportTicket,
  listSupportTickets,
  readClosureBoard,
  type SupportTicket,
} from '../api/support'
import { supportNotice, type ClosureBoard } from '../domain/it7-closure'
import StatePanel from '../components/StatePanel.vue'
import SupportCompose from '../components/SupportCompose.vue'
import SupportConversation from '../components/SupportConversation.vue'
import { userFacingError } from '../platform/user-facing-error'

type ViewState = 'loading' | 'ready' | 'empty' | 'permission' | 'recovery' | 'error'

const ui = useLearningUi()
const route = useRoute()
const session = useSessionStore()
const replyCopy = computed(() => localTicketCopy(ui.locale.value))
const repliesEnabled = import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORT_FILES === '1'
  && typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
const detailCard = ref<HTMLElement | null>(null)
const supportCopy = computed(() => supportTextCopy(ui.locale.value))
const state = ref<ViewState>('loading')
const lastError = ref<string | null>(null)
const tickets = ref<SupportTicket[]>([])
const selected = ref<SupportTicket | null>(null)
const closure = ref<ClosureBoard | null>(null)
const categoryNames: Record<string, string> = {
  CONTENT_CORRECTION: '内容有误', ACCOUNT_ACCESS: '账号登录', BILLING: '订单与权益',
  LEARNING_DATA: '学习记录', PRIVACY_REQUEST: '隐私与数据', TECHNICAL: '使用问题',
}
const stateNames: Record<string, string> = {
  OPEN: '已提交', ACKNOWLEDGED: '已受理', IN_PROGRESS: '处理中',
  WAITING_CUSTOMER: '等待补充信息', RESOLVED: '已解决', CLOSED: '已关闭',
}
function dueDate(value: string | null): string {
  if (!value) return '待确认'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '待确认' : new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

function stateFrom(error: unknown): ViewState {
  const status = (error as { status?: number })?.status
  if (status === 403) return 'permission'
  if (status === 409) return 'recovery'
  return 'error'
}

const next = ref<string | null>(null)
let listVersion = 0
let detailVersion = 0
async function load(more = false): Promise<void> {
  const cursor = more === true ? next.value : null
  const version = ++listVersion
  if (!cursor) {
    detailVersion++
    tickets.value = []
    selected.value = null
    next.value = null
  }
  state.value = 'loading'
  lastError.value = null
  try {
    const result = await listSupportTickets(cursor)
    if (listVersion !== version) return
    tickets.value = [...tickets.value, ...result.tickets]
    next.value = result.next
    state.value = tickets.value.length ? 'ready' : 'empty'
  } catch (error) {
    if (listVersion !== version) return
    next.value = null
    tickets.value = []
    selected.value = null
    state.value = stateFrom(error)
    lastError.value = error instanceof Error ? error.message : '客服工单暂时不可用。'
  }
}

async function open(ticketId: string): Promise<void> {
  const version = ++detailVersion
  const list = listVersion
  lastError.value = null
  try {
    const ticket = await getSupportTicket(ticketId)
    if (version !== detailVersion || list !== listVersion) return
    if (ticket?.ticketId !== ticketId) throw new Error('SUPPORT_DETAIL_MISMATCH')
    selected.value = ticket
  } catch (error) {
    if (version !== detailVersion || list !== listVersion) return
    selected.value = null
    state.value = stateFrom(error)
    lastError.value = error instanceof Error ? error.message : '工单读取未完成。'
  }
}

/** The new ticket opens at once, so the learner sees what was sent and where the reply will be. */
async function created(ticketId: string): Promise<void> {
  await load()
  await open(ticketId)
}

function stateChanged(next: string): void {
  if (!selected.value) return
  selected.value.state = next as SupportTicket['state']
  const row = tickets.value.find((ticket) => ticket.ticketId === selected.value?.ticketId)
  if (row) row.state = selected.value.state
}

function repliesChanged(count: number) {
  const row = tickets.value.find(item => selected.value?.ticketId === item.ticketId)
  if (row) row.unreadReplies = count
}
watch(() => session.authGeneration, () => {
  listVersion++
  detailVersion++
  selected.value = closure.value = next.value = null
  tickets.value = []
  if (session.isAuthenticated) void load()
}, { flush:'sync' })
onMounted(async () => {
  const generation = session.authGeneration
  const reply = repliesEnabled ? replyTicket(route.query.reply) : undefined
  void readClosureBoard().then((board) => { if (generation === session.authGeneration) closure.value = board }).catch(() => {})
  const initial = detailVersion + 1
  await load()
  if (reply && generation === session.authGeneration && state.value === 'ready' && detailVersion === initial) {
    await open(reply)
    await nextTick()
    if (selected.value?.ticketId === reply) detailCard.value?.scrollIntoView({ block:'center' })
  }
})
</script>

<template>
  <main class="page-stack v2-page v2-page--support">
    <ExperienceHeader page="Support" icon="help" />
    <div class="v2-support-body"><div class="v2-support-main">
    <section class="info-card v2-support-card" :aria-label="supportCopy.composeTitle">
      <div class="yx-section-heading"><div><h3>{{ supportCopy.composeTitle }}</h3></div></div>
      <SupportCompose @created="created" />
      <p v-if="supportNotice(closure)">{{ supportNotice(closure) }}</p>
    </section>
    <StatePanel
      v-if="state === 'loading' || state === 'permission' || state === 'error' || state === 'recovery'"
      :state="state === 'recovery' ? 'error' : state"
      title="客服与帮助"
      :description="state === 'permission' ? '当前账号暂时不能查看工单。' : state === 'recovery' ? '请刷新后重试。' : userFacingError(lastError, '暂时无法读取工单，请稍后重试。')"
      :action-label="state === 'error' || state === 'recovery' ? '重试' : ''"
      @action="load()"
    />
    <template v-if="state === 'ready' || state === 'empty' || tickets.length">
      <section class="info-card v2-support-card" aria-label="我的工单">
        <div class="yx-section-heading"><div><h3>我的工单</h3></div><span class="yx-fact-tag">{{ tickets.length }} 张</span></div>
        <p v-if="!tickets.length" class="yx-fact-tag">暂无可见工单。</p>
        <ul v-else class="yx-ticket-list">
          <li v-for="ticket in tickets" :key="ticket.ticketId">
            <button type="button" @click="open(ticket.ticketId)">
              <strong>工单 {{ ticket.ticketId }}</strong>
              <span class="yx-pill" :class="ticket.state === 'OPEN' ? 'yx-pill--warning' : ticket.state === 'CLOSED' ? 'yx-pill--muted' : ''">{{ stateNames[ticket.state] ?? '处理中' }}</span>
              <small>{{ categoryNames[ticket.categoryCode] ?? '历史分类' }}</small>
              <small v-if="repliesEnabled && ticket.unreadReplies" data-ticket-reply-count>{{ replyCopy.unread }} {{ ticket.unreadReplies }}</small>
            </button>
          </li>
        </ul>
        <button v-if="next" type="button" class="button" :disabled="state === 'loading'" @click="load(true)">
          {{ learnerI18n.t('experience.ticketMore') }}
        </button>
      </section>
      <section v-if="selected" ref="detailCard" class="info-card v2-support-card" aria-label="工单详情">
        <div class="yx-section-heading"><div><h3>工单详情</h3></div></div>
        <dl class="yx-stats yx-stats--kv">
          <div><dt>引用</dt><dd>{{ selected.ticketId }}</dd></div>
          <div><dt>分类</dt><dd>{{ categoryNames[selected.categoryCode] ?? '历史分类' }}</dd></div>
          <div><dt>状态</dt><dd>{{ stateNames[selected.state] ?? '处理中' }}</dd></div>
          <div><dt>预计处理时间</dt><dd>{{ dueDate(selected.slaDueAt) }}</dd></div>
        </dl>
        <SupportConversation :ticket-id="selected.ticketId" @state="stateChanged" @replies="repliesChanged" />
      </section>
      <div class="actions v2-support-actions">
        <button class="button" type="button" @click="load()">刷新</button>
      </div>
    </template>
    </div><aside class="v2-support-rail" aria-label="工单提示"><h2>工单提示</h2><ol><li>提交后可在“我的工单”查看处理进度。</li><li>打开工单可查看客服回复，也可以补充说明。</li><li>列表打不开可点刷新重试。</li></ol></aside></div>
  </main>
</template>

<style scoped>
.yx-form { display: grid; gap: 14px; }
.yx-form .field { display: grid; gap: 8px; font-size: 13px; font-weight: 600; color: var(--yx-color-text-secondary); }
.yx-form input, .yx-form select, .yx-form textarea {
  padding: 12px;
  border: 1px solid var(--yx-color-border);
  border-radius: 10px;
  background: var(--yx-color-surface-card);
  color: var(--yx-color-text-primary);
  font: inherit;
  font-weight: 400;
}
.yx-ticket-list { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.yx-ticket-list button {
  display: grid;
  gap: 6px;
  width: 100%;
  padding: 14px 16px;
  border: 1px solid var(--yx-color-border);
  border-radius: 12px;
  background: var(--yx-color-surface-card);
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.yx-ticket-list button:hover { border-color: var(--yx-color-brand-primary); }
.yx-ticket-list .yx-pill { justify-self: start; }
.yx-ticket-list small { color: var(--yx-color-text-secondary); font-size: 12px; }
.yx-stats--kv { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
.yx-stats--kv dd { font-size: 14px !important; word-break: break-all; }
.actions { display: flex; gap: 12px; }
@media (max-width: 640px) { .yx-stats--kv { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } }
</style>

<style>
/* Support v2 页面级样式（只做样式）：对齐 webDemo 普通内容页卡片风格（主列 + 侧栏 / 卡片 / 标签）。
 * 选择器全部以 .v2-page--support 开头；颜色只用 --v2-* tokens，不写死色值以适配暗色。 */
.v2-page--support{background:var(--v2-bg);color:var(--v2-ink);font-family:var(--v2-font);display:grid;gap:var(--v2-space-5);align-items:start}
.v2-page--support .v2-support-body{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:var(--v2-space-5);align-items:start;min-width:0}
.v2-page--support .v2-support-main{display:grid;gap:var(--v2-space-5);min-width:0;align-content:start}
.v2-page--support .v2-support-card{background:var(--v2-card);border:1px solid var(--v2-line);border-radius:var(--v2-radius-lg);box-shadow:var(--v2-shadow);padding:var(--v2-space-6);min-width:0}
.v2-page--support .v2-support-card{display:grid;gap:var(--v2-space-4);align-content:start}
.v2-page--support .yx-section-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:var(--v2-space-4)}
.v2-page--support .yx-section-heading>div{display:grid;gap:var(--v2-space-1);min-width:0}
.v2-page--support .v2-support-card h3{margin:0;font-size:var(--v2-text-lg);color:var(--v2-ink);line-height:1.4}
.v2-page--support .v2-support-card p{margin:0;color:var(--v2-mut);font-size:var(--v2-text-sm);line-height:1.6}
.v2-page--support .yx-fact-tag{display:inline-flex;align-items:center;width:fit-content;max-width:100%;padding:var(--v2-space-1) var(--v2-space-3);border-radius:var(--v2-radius-pill);background:var(--v2-soft);color:var(--v2-mut);font-size:var(--v2-text-xs);line-height:1.6}
.v2-page--support .yx-ticket-list{display:grid;gap:var(--v2-space-3);margin:0;padding:0;list-style:none}
.v2-page--support .yx-ticket-list li button{display:grid;gap:var(--v2-space-2);width:100%;padding:var(--v2-space-4);background:var(--v2-surface);border:1px solid var(--v2-line);border-radius:var(--v2-radius-md);color:var(--v2-ink);text-align:left;cursor:pointer;transition:border-color var(--v2-motion-fast)}
.v2-page--support .yx-ticket-list li button:hover{border-color:var(--v2-brand)}
.v2-page--support .yx-ticket-list strong{color:var(--v2-ink);font-size:var(--v2-text-sm);font-weight:700}
.v2-page--support .yx-ticket-list small{color:var(--v2-mut);font-size:var(--v2-text-xs)}
.v2-page--support .yx-pill{display:inline-flex;align-items:center;justify-self:start;padding:var(--v2-space-1) var(--v2-space-3);border-radius:var(--v2-radius-pill);font-size:var(--v2-text-xs);font-weight:700;border:1px solid var(--v2-line);background:var(--v2-soft);color:var(--v2-brand)}
.v2-page--support .yx-pill--warning{background:var(--v2-warn-soft);color:var(--v2-warn)}
.v2-page--support .yx-pill--muted{background:var(--v2-surface);color:var(--v2-mut)}
.v2-page--support .yx-stats--kv{display:grid;gap:var(--v2-space-3);margin:0;padding:0}
.v2-page--support .yx-stats--kv div{display:grid;gap:var(--v2-space-1);padding:var(--v2-space-3) var(--v2-space-4);background:var(--v2-surface);border:1px solid var(--v2-line);border-radius:var(--v2-radius-md);min-width:0}
.v2-page--support .yx-stats--kv dt{color:var(--v2-mut);font-size:var(--v2-text-xs)}
.v2-page--support .yx-stats--kv dd{margin:0;font-weight:600;color:var(--v2-ink)}
.v2-page--support .v2-support-actions{display:flex;gap:var(--v2-space-3);flex-wrap:wrap}
.v2-page--support .button{min-height:40px;padding:0 var(--v2-space-4);border:1px solid var(--v2-brand);border-radius:var(--v2-radius-sm);background:var(--v2-brand);color:var(--v2-inverse);font-weight:750;cursor:pointer;justify-self:start;transition:background-color var(--v2-motion-fast)}
.v2-page--support .button:hover:not(:disabled){background:var(--v2-brand2);border-color:var(--v2-brand2);color:var(--v2-inverse)}
.v2-page--support .button:disabled{opacity:.5;cursor:not-allowed}
.v2-page--support .v2-support-rail{background:var(--v2-card);border:1px solid var(--v2-line);border-radius:var(--v2-radius-lg);box-shadow:var(--v2-shadow);padding:var(--v2-space-6);min-width:0}
.v2-page--support .v2-support-rail{position:sticky;top:var(--v2-space-6);display:grid;align-content:start;gap:var(--v2-space-3)}
.v2-page--support .v2-support-rail h2{margin:0;font-size:var(--v2-text-lg);color:var(--v2-ink)}
.v2-page--support .v2-support-rail ol{margin:0;padding-left:var(--v2-space-5);display:grid;gap:var(--v2-space-2);color:var(--v2-mut);font-size:var(--v2-text-sm);line-height:1.7}
.v2-page--support button:focus-visible,.v2-page--support a:focus-visible{outline:2px solid var(--v2-brand);outline-offset:2px}
@media(max-width:1190px){.v2-page--support .v2-support-body{grid-template-columns:minmax(0,1fr) 250px}}
@media(max-width:900px){.v2-page--support .v2-support-body{grid-template-columns:1fr}.v2-page--support .v2-support-rail{position:static}}
</style>
