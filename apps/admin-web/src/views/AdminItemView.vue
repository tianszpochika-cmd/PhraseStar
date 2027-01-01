<script setup lang="ts">
import {
  decisionLabel,
  explainContentError,
  isOwnSubmission,
  isRejection,
} from "../platform/content-review";
import EditorialItemWorkbench from "../components/EditorialItemWorkbench.vue";
import { editorialItems } from "../../../../packages/i18n/src/editorial-items";
import { authLocale } from "../auth/i18n";
import { ui } from "../platform/experience";
import AdminPageIntro from "../components/AdminPageIntro.vue";
import { computed, defineAsyncComponent, onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  listItems,
  itemLifecycle,
  itemReview,
  importBatch,
  batchKeyFor,
  type BatchEntry,
  type ContentItemRow,
} from "../api/content-items";
import { LEXEME_PACK as DEFAULT_PACK } from "../api/lexeme";
import { localDraftPack } from "../platform/local-draft-pack";
import { parseItemBatch, batchFileLimit, canApplyItems } from "../platform/item-import";
import { useAdminStore } from "../stores/admin";
import { contentStatusText } from "../domain/content-status";
import SchedulePanel from "../components/SchedulePanel.vue";

type ViewState = "loading" | "ready" | "empty" | "permission" | "error";

const session = useAdminStore();
const selectedPack = localDraftPack("items");
const LEXEME_PACK = selectedPack ?? DEFAULT_PACK;
const localWorkbook = import.meta.env.DEV && import.meta.env.VITE_LOCAL_OUTLINE === "1"
  && typeof window !== "undefined" && window.location.origin === "http://127.0.0.1:18181";
const LocalCourseItemExport = import.meta.env.DEV && typeof window !== "undefined" && window.location.hostname === "127.0.0.1"
  ? defineAsyncComponent(() => import("../components/LocalCourseItemExport.vue")) : null;
const PlacementBank = import.meta.env.DEV && import.meta.env.VITE_LOCAL_PLACEMENT === "1"
  && typeof window !== "undefined" && window.location.hostname === "127.0.0.1"
  ? defineAsyncComponent(() => import("../components/PlacementBank.vue")) : null;
const rows = ref<ContentItemRow[]>([]);
const state = ref<ViewState>("loading");
const lastError = ref<string | null>(null);
const nextCursor = ref<string | null>(null);
const loadingMore = ref(false);

const kind = ref("");
const q = ref("");
const availability = ref("");

const canRead = computed(() => session.can("admin.content.read"));
const canWrite = computed(() => session.can("admin.content.write") && session.can("content:write"));
const canPublish = computed(() => session.can("admin.content.publish") && session.can("content:publish"));

const workbench = ref<InstanceType<typeof EditorialItemWorkbench>>();
const editorial = computed(() => editorialItems(authLocale.value));
function canReview(stage:"FIRST"|"FINAL"):boolean {
  const permission=stage==="FIRST"?"content:review:first":"content:review:final";
  const legacy=stage==="FIRST"?"admin.content.review.l1":"admin.content.review.l2";
  return canRead.value && (session.can(permission) || session.can(legacy));
}

const batchVisible = ref(false);
const batchText = ref("");
const batchBusy = ref(false);
const batchResult = ref<Record<string, unknown> | null>(null);
/** Precheck receipt; apply is only offered after a precheck of exactly these entries. */
const batchCheck = ref<Record<string, unknown> | null>(null);
const batchCheckedText = ref("");
const batchFileError = ref("");
const batchFile = ref<HTMLInputElement | null>(null);
const batchFileRows = ref(0);
const batchRows = computed(() => {
  const source = batchResult.value ?? batchCheck.value;
  const rows = source && Array.isArray(source.items) ? (source.items as Record<string, unknown>[]) : [];
  return rows.filter((row) => row.status !== "READY" && row.status !== "ACCEPTED");
});
const canApplyBatch = computed(
  () =>
    !batchBusy.value && canApplyItems(batchCheck.value, batchCheckedText.value, batchText.value),
);
function batchStatusLabel(status: unknown): string {
  return (
    { READY: "可导入", ACCEPTED: "已导入", SKIPPED: "跳过", INVALID: "校验失败", FAILED: "失败" } as Record<string, string>
  )[String(status)] ?? String(status ?? "");
}

const KINDS: Array<{ label: string; value: string }> = [
  { label: "全部", value: "" },
  { label: "题目", value: "QUESTION" },
  { label: "例句", value: "EXAMPLE" },
  { label: "语法点", value: "GRAMMAR_POINT" },
  { label: "段落", value: "PASSAGE" },
  { label: "练习", value: "EXERCISE" },
  { label: "听写", value: "DICTATION" },
  { label: "跟读", value: "SHADOWING" },
];

const scheduleTargets = computed(() =>
  rows.value
    .filter((row) => row.availability === "APPROVED")
    .slice(0, 50)
    .map((row) => ({
      type: "ITEM" as const,
      ref: row.itemId,
      label: `${row.kind} ${row.stem.slice(0, 24) || row.itemId}`,
    })),
);

async function load(reset = true): Promise<void> {
  if (!reset && (!nextCursor.value || loadingMore.value)) return;
  if (!reset) loadingMore.value = true;
  if (!canRead.value) {
    state.value = "permission";
    lastError.value = "当前会话没有内容读取权限。";
    return;
  }
  if (reset) state.value = "loading";
  lastError.value = null;
  try {
    const page = await listItems({
      packCode: selectedPack,
      kind: kind.value || undefined,
      q: q.value,
      availability: availability.value || undefined,
      limit: 50,
      cursor: reset ? undefined : (nextCursor.value ?? undefined),
    });
    rows.value = reset ? page.rows : [...rows.value, ...page.rows];
    nextCursor.value = page.nextCursor;
    state.value = rows.value.length ? "ready" : "empty";
  } catch (error) {
    state.value = "error";
    lastError.value =
      error instanceof Error ? error.message : "条目列表读取失败。";
  } finally {
    loadingMore.value = false;
  }
}

function openCreate():void {
  if (canWrite.value) workbench.value?.begin();
}
function openEdit(row:ContentItemRow):void {
  if (canWrite.value && canEditRow(row)) workbench.value?.begin(row);
}

function canEditRow(row: ContentItemRow): boolean {
  return row.availability !== "IN_REVIEW" && row.availability !== "ARCHIVED";
}

function ownSubmission(row: ContentItemRow): boolean {
  return isOwnSubmission(row.reviewTrail, session.principal?.subject);
}

function trailText(row: ContentItemRow): string {
  const trail = row.reviewTrail;
  if (row.availability === "IN_REVIEW" && trail.submittedBy)
    return `待审 · 提交人 ${trail.submittedBy}`;
  if (isRejection(trail))
    return `${decisionLabel(trail.lastDecision)}（${trail.lastReviewer ?? ""}）：${trail.lastNote ?? ""}`;
  return decisionLabel(trail.lastDecision);
}

async function runReject(row: ContentItemRow, stage: "FIRST" | "FINAL"): Promise<void> {
  if(!canReview(stage) || ownSubmission(row))return;
  let note = "";
  try {
    const result = await ElMessageBox.prompt(
      "退回给作者修改。请写清楚需要改什么，作者会看到这段说明。",
      stage === "FIRST" ? "一审退回" : "二审退回",
      {
        confirmButtonText: "退回",
        cancelButtonText: "取消",
        inputType: "textarea",
        inputPlaceholder: "例如：答案解析不完整；选项 C 有歧义",
        inputValidator: (value: string) =>
          (value?.trim().length ?? 0) > 0 && value.trim().length <= 500
            ? true
            : "请填写 1 到 500 字的退回原因",
      },
    );
    note = (result as { value: string }).value.trim();
  } catch {
    return;
  }
  try {
    await itemReview(row, stage, "CHANGES_REQUESTED", note);
    ElMessage.success("已退回，作者修改后可以重新送审。");
    await load();
  } catch (error) {
    ElMessage.error(explainContentError(error, "退回失败。"));
  }
}

async function runLifecycle(
  row: ContentItemRow,
  command:
    "ITEM_SUBMIT_REVIEW" | "ITEM_PUBLISH" | "ITEM_UNPUBLISH" | "ITEM_ARCHIVE",
): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确认对条目 ${row.itemId} 执行 ${command}？`,
      "条目生命周期",
      { type: "warning", confirmButtonText: "确认", cancelButtonText: "取消" },
    );
  } catch {
    return;
  }
  try {
    await itemLifecycle(row, command);
    ElMessage.success("已提交。");
    await load();
  } catch (error) {
    ElMessage.error(explainContentError(error, "提交失败。"));
  }
}

async function runReview(
  row: ContentItemRow,
  stage: "FIRST" | "FINAL",
): Promise<void> {
  if (!canReview(stage) || ownSubmission(row)) return;
  try {
    await itemReview(row, stage);
    ElMessage.success("审核已提交。");
    await load();
  } catch (error) {
    ElMessage.error(explainContentError(error, "审核失败。"));
  }
}

function batchTemplate(): string {
  return [
    {
      kind: "QUESTION",
      stem: "Choose: I ___ a habit.",
      fields: {
        options: ["build", "builds"],
        answerIndex: 0,
        explanation: "固定搭配",
        cefr: "A2",
      },
    },
    {
      kind: "EXAMPLE",
      stem: "Build a habit.",
      fields: { translation: "养成一个习惯。" },
    },
  ]
    .map((row) => JSON.stringify(row))
    .join("\n");
}

async function readBatchFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || batchBusy.value || !canWrite.value) return;
  batchBusy.value = true;
  batchCheck.value = batchResult.value = null;
  batchFileError.value = "";
  batchFileRows.value = 0;
  const authGeneration = session.authGeneration;
  try {
    const workbook = localWorkbook && /\.xlsx$/i.test(file.name);
    if (!file.size || file.size > batchFileLimit || (!workbook && !/\.(csv|json|jsonl)$/i.test(file.name)))
      throw new Error(ui(workbook ? "itemImport.workbookSize" : "itemImport.size"));
    let data: ArrayBuffer;
    if (workbook) {
      const response = await fetch("/__local_item_workbook", {
        method: "POST", body: file, credentials: "omit", redirect: "error", mode: "same-origin",
        headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      if (!response?.ok || !response.headers.get("content-type")?.startsWith("application/x-ndjson"))
        throw new Error(ui(response?.status === 422 ? "itemImport.workbookInvalid" : "itemImport.workbookUnavailable"));
      data = await response.arrayBuffer();
    } else {
      data = await file.arrayBuffer();
    }
    const source = new TextDecoder("utf-8", { fatal: true }).decode(data);
    const fileEntries = parseItemBatch(source, LEXEME_PACK, ui);
    if (!canWrite.value || authGeneration !== session.authGeneration) return;
    batchText.value = source;
    batchFileRows.value = fileEntries.length;
  } catch (error) {
    batchFileError.value = error instanceof TypeError ? ui("itemImport.size") :
      error instanceof Error ? error.message : ui("itemImport.row", {row: 1});
  } finally {
    batchBusy.value = false;
  }
}

function readBatchEntries(): BatchEntry[] | null {
  let entries: BatchEntry[];
  try {
    entries = parseItemBatch(batchText.value, LEXEME_PACK, ui);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "批量解析失败。");
    return null;
  }
  return entries;
}

async function checkBatch(): Promise<void> {
  if (batchBusy.value || !canWrite.value) return;
  batchResult.value = null;
  batchCheck.value = null;
  const entries = readBatchEntries();
  if (!entries) return;
  batchBusy.value = true;
  try {
    const submitted = batchText.value;
    batchCheck.value = await importBatch(entries, { dryRun: true });
    batchCheckedText.value = submitted;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "预检失败。");
  } finally {
    batchBusy.value = false;
  }
}

async function runBatch(): Promise<void> {
  if (batchBusy.value || !canWrite.value || !canApplyBatch.value) return;
  const entries = readBatchEntries();
  if (!entries) return;
  batchBusy.value = true;
  try {
    batchResult.value = await importBatch(entries, { batchKey: await batchKeyFor(entries) });
    batchCheck.value = null;
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "批量导入失败。");
  } finally {
    batchBusy.value = false;
  }
}

onMounted(() => {
  void load();
});
</script>

<template>
  <div class="view-stack">
    <div class="questions-page">
    <el-tag v-if="selectedPack && canRead" type="info" data-draft-pack>{{ selectedPack }}</el-tag>
    <AdminPageIntro
      ><el-space wrap>
        <PlacementBank v-if="PlacementBank && session.isAuthenticated && canRead && (canWrite || canPublish || session.can('content:review:final'))"
          :key="session.authGeneration" :edit="canWrite" :publish="canPublish"
          :review="(canWrite && canPublish) || session.can('content:review:final')" />
        <el-button @click="batchVisible = true" :disabled="!canWrite"
          >批量导入</el-button
        >
        <LocalCourseItemExport
          v-if="LocalCourseItemExport && session.isAuthenticated && canRead && canWrite && state === 'ready'"
          :key="session.authGeneration" :rows="rows" :pack="LEXEME_PACK" />
        <el-button type="primary" :disabled="!canWrite" data-item-create @click="openCreate()"
          >新建条目</el-button
        >
      </el-space></AdminPageIntro
    >

    <el-card shadow="never">
      <el-space wrap class="questions-toolbar">
        <el-select
          v-model="kind"
          :aria-label="ui('filters.kind')"
          placeholder="类型"
          clearable
          style="width: 140px"
        >
          <el-option
            v-for="k in KINDS"
            :key="k.value"
            :label="k.label"
            :value="k.value"
          />
        </el-select>
        <el-input
          v-model="q"
          placeholder="搜索题干"
          clearable
          style="width: 220px"
          @keyup.enter="load()"
        />
        <el-select
          v-model="availability"
          :aria-label="ui('filters.state')"
          placeholder="状态"
          clearable
          style="width: 150px"
          ><el-option
            v-for="s in [
              'DRAFT',
              'IN_REVIEW',
              'APPROVED',
              'PUBLISHED',
              'ARCHIVED',
            ]"
            :key="s"
            :label="contentStatusText(s)"
            :value="s" /></el-select
        ><el-button
          :loading="state === 'loading'"
          :disabled="!canRead"
          @click="load()"
          >查询</el-button
        ><el-button
          @click="
            q = '';
            kind = '';
            availability = '';
            load();
          "
          >{{ ui("clear") }}</el-button
        >
      </el-space>
    </el-card>

    <el-alert
      v-if="state === 'permission'"
      title="当前会话没有内容读取权限"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="state === 'error'"
      :title="lastError ?? '数据暂时不可用'"
      type="error"
      :closable="false"
      show-icon
    />

    <el-card shadow="never" class="questions-list">
      <template #header><div class="card-header"><span>题目与练习</span><el-tag>{{ rows.length }} 条</el-tag></div></template>
      <el-skeleton v-if="state === 'loading'" :rows="5" animated /><el-table
        v-else-if="rows.length && state === 'ready'"
        :data="rows"
        stripe
      >
        <el-table-column label="类型" width="90"><template #default="scope">{{ KINDS.find((item) => item.value === scope.row.kind)?.label ?? scope.row.kind }}</template></el-table-column>
        <el-table-column
          prop="stem"
          label="题干/例句"
          min-width="220"
          show-overflow-tooltip
        />
        <el-table-column prop="availability" label="状态" width="130">
          <template #default="scope"
            >{{ contentStatusText(scope.row.availability) }}
            <el-tag
              v-if="scope.row.reviewTrail.revisionOfLive"
              type="warning"
              effect="plain"
              size="small"
              title="这是已发布条目的修订稿；学员仍看到旧版，直到修订稿重新发布"
              >修订中</el-tag
            ></template
          >
        </el-table-column>
        <el-table-column label="审核意见" min-width="200">
          <template #default="scope">
            <span
              :style="{
                color: isRejection(scope.row.reviewTrail)
                  ? 'var(--el-color-danger)'
                  : undefined,
              }"
              >{{ trailText(scope.row) || "—" }}</span
            >
          </template>
        </el-table-column>
        <el-table-column prop="stateVersion" label="版本" width="80" />
        <el-table-column label="动作" width="300" fixed="right">
          <template #default="scope">
            <el-space wrap :data-item-row="scope.row.itemId">
              <el-button v-if="canWrite || scope.row.availability==='IN_REVIEW' && canReview(scope.row.firstReviewer?'FINAL':'FIRST')"
                size="small" link data-item-inspect @click="workbench?.begin(scope.row,true)">{{ editorial.preview }}</el-button>
              <el-button
                size="small"
                data-item-edit
                :disabled="!canWrite || !canEditRow(scope.row)"
                :title="
                  canEditRow(scope.row)
                    ? ''
                    : '审核中或已归档的条目不能编辑；审核员退回后作者才能修改'
                "
                @click="openEdit(scope.row)"
                >{{
                  scope.row.availability === "PUBLISHED" ||
                  scope.row.availability === "APPROVED"
                    ? "修订"
                    : "编辑"
                }}</el-button
              >
              <el-button
                v-if="scope.row.availability === 'DRAFT'"
                size="small"
                type="primary"
                link
                :disabled="!canWrite"
                data-item-submit @click="runLifecycle(scope.row, 'ITEM_SUBMIT_REVIEW')"
                >送审</el-button
              >
              <el-button
                v-if="scope.row.availability === 'IN_REVIEW'"
                size="small"
                type="primary"
                link
                :disabled="
                  !canReview('FIRST') || !!scope.row.firstReviewer || ownSubmission(scope.row)
                "
                :title="
                  ownSubmission(scope.row)
                    ? '你是提交人，不能审核自己的提交，请换一位审核员'
                    : ''
                "
                data-item-approve-first @click="runReview(scope.row, 'FIRST')"
                >一审通过</el-button
              >
              <el-button
                v-if="scope.row.availability === 'IN_REVIEW'"
                size="small"
                type="danger"
                link
                :disabled="
                  !canReview('FIRST') || !!scope.row.firstReviewer || ownSubmission(scope.row)
                "
                data-item-reject-first @click="runReject(scope.row, 'FIRST')"
                >一审退回</el-button
              >
              <el-button
                v-if="scope.row.availability === 'IN_REVIEW'"
                size="small"
                type="primary"
                link
                :disabled="
                  !canReview('FINAL') || !scope.row.firstReviewer || ownSubmission(scope.row)
                "
                :title="
                  ownSubmission(scope.row)
                    ? '你是提交人，不能审核自己的提交，请换一位审核员'
                    : ''
                "
                data-item-approve-final @click="runReview(scope.row, 'FINAL')"
                >二审通过</el-button
              >
              <el-button
                v-if="scope.row.availability === 'IN_REVIEW'"
                size="small"
                type="danger"
                link
                :disabled="
                  !canReview('FINAL') || !scope.row.firstReviewer || ownSubmission(scope.row)
                "
                @click="runReject(scope.row, 'FINAL')"
                >二审退回</el-button
              >
              <el-button
                v-if="scope.row.availability === 'APPROVED'"
                size="small"
                type="success"
                link
                :disabled="!canPublish"
                data-item-publish @click="runLifecycle(scope.row, 'ITEM_PUBLISH')"
                >发布</el-button
              >
              <el-button
                v-if="scope.row.availability === 'PUBLISHED'"
                size="small"
                type="warning"
                link
                :disabled="!canPublish"
                data-item-withdraw @click="runLifecycle(scope.row, 'ITEM_UNPUBLISH')"
                >下线</el-button
              >
            </el-space>
          </template>
        </el-table-column>
      </el-table>
      <el-empty
        v-else-if="state === 'empty'"
        :description="ui('empty')"
      /><el-button v-else @click="load()">{{ ui("retry") }}</el-button>
    </el-card>

    <div v-if="nextCursor" class="list-footer">
      <span>{{ ui("total", { count: rows.length }) }}</span
      ><el-button :loading="loadingMore" @click="load(false)"
        >加载更多</el-button
      >
    </div>
    <SchedulePanel :pack-code="LEXEME_PACK" :targets="scheduleTargets" />

    <EditorialItemWorkbench v-if="canRead && session.isAuthenticated" ref="workbench" :key="session.authGeneration"
      :pack="LEXEME_PACK" :rows="rows" :local="localWorkbook" @saved="load()" />

    <el-dialog
      v-model="batchVisible"
      :title="ui('itemImport.title')"
      top="5vh"
      width="min(680px, 94vw)"
    >
      <el-alert
        :title="ui(localWorkbook ? 'itemImport.workbookHint' : 'itemImport.hint')"
        type="info"
        :closable="false"
        show-icon
      />
      <el-space wrap class="batch-file">
        <el-button :disabled="batchBusy" @click="batchFile?.click()">{{ ui("itemImport.file") }}</el-button>
        <input type="file" hidden ref="batchFile" data-batch-file :accept="localWorkbook ? '.csv,.json,.jsonl,.xlsx' : '.csv,.json,.jsonl'"
          :disabled="batchBusy" @change="readBatchFile" />
        <span role="status" v-if="batchFileRows">{{ ui("itemImport.fileRead", { count: batchFileRows }) }}</span>
      </el-space>
      <el-alert v-if="batchFileError" data-batch-error :title="batchFileError" type="error" show-icon
        @close="batchFileError = ''" />
      <el-button
        :disabled="batchBusy"
        class="batch-example-button"
        @click="batchText = batchTemplate(); batchFileRows = 0; batchFileError = ''"
        >填入格式示例</el-button
      ><el-input
        v-model="batchText"
        @input="batchFileRows = 0; batchFileError = ''"
        :disabled="batchBusy"
        type="textarea"
        :rows="10"
        :placeholder="batchTemplate()"
      />
      <el-card v-if="batchCheck && !batchResult" shadow="never" style="margin-top: 12px" class="questions-batch-check">
        <p>
          预检：总数 {{ batchCheck.total }} · 可导入 {{ batchCheck.ready }} · 跳过
          {{ batchCheck.skipped }} · 校验失败 {{ batchCheck.invalid }}
        </p>
        <p v-if="batchCheckedText !== batchText" class="batch-stale">内容已修改，请重新预检。</p>
      </el-card>
      <el-card v-if="batchResult" shadow="never" style="margin-top: 12px" class="questions-batch-result">
        <p>
          总数 {{ batchResult.total }} · 成功 {{ batchResult.accepted }} · 跳过
          {{ batchResult.skipped }} · 失败 {{ batchResult.failed }}
        </p>
      </el-card>
      <el-table v-if="batchRows.length" :data="batchRows" size="small" max-height="240" style="margin-top: 8px">
        <el-table-column label="行" width="60">
          <template #default="{ row }">{{ Number(row.index) + 1 }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">{{ batchStatusLabel(row.status) }}</template>
        </el-table-column>
        <el-table-column label="代码" width="180">
          <template #default="{ row }">{{ row.errorCode ?? row.reason }}</template>
        </el-table-column>
        <el-table-column label="说明" prop="message" />
      </el-table>
      <template #footer>
        <el-button @click="batchVisible = false">关闭</el-button>
        <el-button :loading="batchBusy" @click="checkBatch()">预检</el-button>
        <el-button type="primary" :loading="batchBusy" :disabled="!canApplyBatch" @click="runBatch()"
          >确认导入</el-button
        >
      </template>
    </el-dialog>
    </div>
  </div>
</template>

<style scoped>
.batch-file { display: flex; margin-block: var(--el-dialog-padding-primary); }
.questions-page :deep(.view-intro__actions) { min-width:0; max-width:100%; flex-shrink:1; }
.questions-page :deep(.view-intro__actions .el-space) { max-width:100%; flex-wrap:wrap; }
</style>
