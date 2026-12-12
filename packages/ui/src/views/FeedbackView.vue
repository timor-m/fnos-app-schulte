<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ArrowLeft, Check, ChevronRight, CircleHelp, Copy, Lightbulb, LoaderCircle, MessageSquare, Plus, RefreshCw, Search, X } from "lucide-vue-next";
import FeedbackAttachments from "../feedback/FeedbackAttachments.vue";
import FeedbackAttachmentPicker from "../feedback/FeedbackAttachmentPicker.vue";
import { feedbackCategory, feedbackSnapshotDisplay, feedbackStatus, feedbackStatusTone, operationKey, requestFeedback, ticketNumberPattern, type Environment, type FeedbackTicket } from "../feedback/client";
import { hasUnreadFeedback, rememberFeedback, updateFeedbackTickets } from "../feedback/notifications";

const props = defineProps<{ ticketNumber?: string | null }>();
const emit = defineEmits<{ back: []; list: []; ticket: [number: string] }>();
const tickets = ref<FeedbackTicket[]>([]);
const query = ref("");
const page = ref(1);
const total = ref(0);
const listError = ref("");
const loading = ref(false);
const selected = ref<FeedbackTicket | null>(null);
const selectedNumber = ref("");
const eventPage = ref(1);
const detailLoading = ref(false);
const detailError = ref("");
const statusText = ref("");
const actionBusy = ref(false);
const modal = ref<"form" | "success" | null>(null);
const submitting = ref(false);
const error = ref("");
const category = ref("problem");
const feedbackTypes = [
  { value: "problem", label: "使用问题", icon: CircleHelp },
  { value: "suggestion", label: "功能建议", icon: Lightbulb },
  { value: "other", label: "其他反馈", icon: MessageSquare }
];
const title = ref("");
const description = ref("");
const steps = ref("");
const message = ref("");
const attachments = ref<File[]>([]);
const messageAttachments = ref<File[]>([]);
const environment = ref<Environment>();
const environmentFailed = ref(false);
const environmentLoading = ref(false);
const created = ref("");
const successHeading = ref<HTMLElement | null>(null);
let listSequence = 0;
let detailSequence = 0;
let timer: ReturnType<typeof setTimeout>;
let statusTimer: ReturnType<typeof setTimeout>;
let alive = true;

async function loadList() {
  const sequence = ++listSequence;
  loading.value = true;
  listError.value = "";
  const params = new URLSearchParams({ page: String(page.value), pageSize: "20" });
  const search = query.value.trim();
  if (search) {
    const exact = ticketNumberPattern.test(search);
    params.set(exact ? "number" : "q", exact ? search.toUpperCase() : search);
  }
  try {
    const list = await requestFeedback<{ items: FeedbackTicket[]; total: number }>("tickets?" + params);
    if (sequence !== listSequence) return;
    tickets.value = list.items;
    total.value = list.total;
    updateFeedbackTickets(list.items);
  } catch (cause) {
    if (sequence === listSequence) listError.value = failure(cause, "反馈加载失败");
  } finally {
    if (sequence === listSequence) loading.value = false;
  }
}
function failure(cause: unknown, fallback: string) { return cause instanceof Error ? cause.message : fallback; }
function announce(text: string) {
  clearTimeout(statusTimer);
  statusText.value = text;
  statusTimer = setTimeout(() => { statusText.value = ""; }, 3000);
}

watch(query, () => {
  clearTimeout(timer);
  ++listSequence;
  loading.value = true;
  timer = setTimeout(() => { page.value = 1; void loadList(); }, 250);
});
onMounted(loadList);
onBeforeUnmount(() => { alive = false; clearTimeout(timer); clearTimeout(statusTimer); ++listSequence; ++detailSequence; });

async function loadDetail(showStatus = false) {
  const number = selectedNumber.value;
  if (!number) return;
  const sequence = ++detailSequence;
  detailLoading.value = true;
  detailError.value = "";
  try {
    const result = await requestFeedback<FeedbackTicket>("tickets/" + encodeURIComponent(number) + "?eventPage=" + eventPage.value + "&eventPageSize=10");
    if (sequence !== detailSequence) return;
    selected.value = result;
    rememberFeedback(result);
    if (showStatus) announce("处理进度已刷新");
  } catch (cause) {
    if (sequence === detailSequence) {
      detailError.value = failure(cause, "反馈详情加载失败");
      statusText.value = "";
    }
  } finally {
    if (sequence === detailSequence) detailLoading.value = false;
  }
}
watch(() => props.ticketNumber, number => {
  ++detailSequence;
  selectedNumber.value = number && ticketNumberPattern.test(number) ? number.toUpperCase() : "";
  selected.value = null;
  statusText.value = "";
  message.value = "";
  messageAttachments.value = [];
  eventPage.value = 1;
  detailError.value = ""; detailLoading.value = false;
  if (selectedNumber.value) void loadDetail();
}, { immediate: true });
function leaveFeedback(destination: "back" | "list") {
  if (actionBusy.value || submitting.value) return;
  const unsentMessage = message.value.trim() || messageAttachments.value.length;
  const unsentForm = title.value.trim() || description.value.trim() || steps.value.trim() || attachments.value.length;
  if ((unsentMessage || (destination === "back" && unsentForm)) && !window.confirm("放弃未保存的修改？")) return;
  if (destination === "back") emit("back");
  else emit("list");
}
async function loadEnvironment() {
  if (environmentLoading.value) return;
  environmentLoading.value = true;
  environmentFailed.value = false;
  try { environment.value = await requestFeedback<Environment>("environment"); }
  catch { environmentFailed.value = true; }
  finally { environmentLoading.value = false; }
}
function openForm() {
  error.value = "";
  statusText.value = "";
  modal.value = "form";
  void loadEnvironment();
}
function closeModal() {
  if (!submitting.value) modal.value = null;
}
function viewSubmitted() { closeModal(); emit("ticket", created.value); }

const retries = new Map<string, { signature: string; key: string }>();
const uploads = new WeakMap<File, { key: string; id?: number; expires: number }>();
async function upload(files: File[]) {
  const ids: number[] = [];
  for (const file of files) {
    let item = uploads.get(file);
    if (!item || item.expires <= Date.now()) {
      item = { key: operationKey(), expires: Date.now() + 23 * 3600000 };
      uploads.set(file, item);
    }
    if (!item.id) {
      const form = new FormData();
      form.set("file", file);
      const result = await requestFeedback<{ id: number }>("upload", { method: "POST", headers: { "idempotency-key": item.key }, body: form });
      item.id = result.id;
    }
    ids.push(item.id);
  }
  return ids;
}
async function post<T>(path: string, value: object, files: File[] = []) {
  const body = JSON.stringify(value);
  let retry = retries.get(path);
  if (!retry || retry.signature !== body) {
    retry = { signature: body, key: operationKey() };
    retries.set(path, retry);
  }
  try {
    const result = await requestFeedback<T>(path, { method: "POST", headers: { "idempotency-key": retry.key }, body });
    retries.delete(path);
    return result;
  } catch (cause) {
    if ((cause as { status?: number })?.status === 410) {
      files.forEach(file => uploads.delete(file));
      retries.delete(path);
    }
    throw cause;
  }
}
async function submit() {
  if (submitting.value || environmentLoading.value) return;
  if (!title.value.trim() || !description.value.trim()) { error.value = "请填写问题标题和详细描述"; return; }
  submitting.value = true;
  error.value = "";
  try {
    const body = {
      category: category.value, title: title.value.trim(), description: description.value.trim(),
      ...(category.value === "problem" ? { reproductionSteps: steps.value.trim() } : {}),
      attachmentIds: await upload(attachments.value)
    };
    const result = await post<{ number: string }>("tickets", body, attachments.value);
    if (!alive) return;
    created.value = result.number;
    category.value = "problem"; title.value = ""; description.value = ""; steps.value = ""; attachments.value = [];
    modal.value = "success";
    void nextTick(() => successHeading.value?.focus({ preventScroll: true }));
    page.value = 1;
    if (query.value) query.value = "";
    else void loadList();
  } catch (cause) { error.value = failure(cause, "提交失败，请重试"); }
  finally { submitting.value = false; }
}
async function updateFeedback(action: "message" | "confirm" | "reopen") {
  if (!selected.value || actionBusy.value || detailLoading.value) return;
  actionBusy.value = true;
  detailError.value = ""; statusText.value = "";
  const path = "tickets/" + selected.value.number;
  try {
    const content = message.value.trim();
    if (action === "message") {
      await post(path + "/messages", { content, attachmentIds: await upload(messageAttachments.value) }, messageAttachments.value);
    } else {
      await post(path + "/resolution", { action, expectedVersion: selected.value.version, ...(content ? { content } : {}) });
    }
    if (!alive) return;
    message.value = "";
    if (action === "message") messageAttachments.value = [];
    eventPage.value = 1;
    await loadDetail();
    void loadList();
    announce(action === "message" ? "补充已发送" : "验证结果已提交");
  } catch (cause) {
    if ((cause as { status?: number })?.status === 409) await loadDetail();
    detailError.value = failure(cause, "操作失败");
  } finally { actionBusy.value = false; }
}
async function copyNumber() {
  const number = modal.value === "success" ? created.value : selectedNumber.value;
  try {
    await navigator.clipboard.writeText(number);
    announce("反馈编号已复制");
  } catch {
    const active = document.activeElement;
    const field = document.createElement("textarea");
    field.value = number;
    field.readOnly = true;
    field.style.cssText = "position:fixed;opacity:0";
    (active?.closest("dialog") || document.body).appendChild(field);
    field.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { /* Select the visible number manually. */ }
    field.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    announce(copied ? "反馈编号已复制" : "复制失败，请手动选择编号");
  }
}
const events = computed(() => [...(selected.value?.events ?? [])].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id));
const latestEvent = computed(() => {
  const latest = events.value[0];
  const ticket = selected.value;
  if (eventPage.value !== 1 || !ticket || !latest) return;
  // A paginated server response can omit a more recent event.
  if ((ticket.eventTotal ?? 0) > events.value.length && Date.parse(ticket.updatedAt) - Date.parse(latest.createdAt) > 120000) return;
  return latest.id;
});
</script>

<template>
  <main class="board-page feedback-page">
    <header class="board-head feedback-page-heading">
      <button class="icon-btn" type="button" aria-label="返回我的" title="返回我的" :disabled="actionBusy" @click="leaveFeedback('back')">
        <ArrowLeft :size="20" aria-hidden="true" />
      </button>
      <div>
        <h1>反馈与进度</h1>
        <p>让每一个问题都有后续</p>
      </div>
    </header>
    <button v-if="selectedNumber" type="button" class="feedback-back" :disabled="actionBusy" @click="leaveFeedback('list')">
      <ArrowLeft :size="16" aria-hidden="true" />返回反馈列表
    </button>
    <template v-if="!selectedNumber">
      <section class="feedback-hero">
        <div class="hero-symbol"><MessageSquare :size="25" /></div>
        <div><h2>遇到问题，或有新的想法？</h2><p>记录问题、补充信息，在这里查看每一步进展。同一应用安装的用户共享反馈记录。</p></div>
        <button type="button" class="feedback-primary" @click="openForm"><Plus :size="17" />提交反馈</button>
      </section>
      <section class="feedback-card feedback-list">
        <div class="list-toolbar">
          <h2 class="feedback-list-title">当前应用的反馈 <span>{{ total }}</span></h2>
          <label class="feedback-search"><Search :size="16" /><input v-model="query" aria-label="搜索反馈" maxlength="80" placeholder="搜索关键词或编号" /></label>
        </div>
        <div class="feedback-list-body" :aria-busy="loading" role="region" aria-label="反馈列表">
          <div v-if="loading" class="feedback-list-loading" :class="{ 'is-refreshing': tickets.length > 0 }" role="status">
            <span><LoaderCircle :size="18" class="spin-icon" aria-hidden="true" />正在加载反馈…</span>
          </div>
          <div v-if="loading && !tickets.length" class="feedback-skeleton" aria-hidden="true">
            <div v-for="index in 3" :key="index" class="feedback-skeleton-row">
              <div><span class="skeleton-meta" /><span class="skeleton-title" /><span class="skeleton-description" /></div>
              <span class="skeleton-status" />
            </div>
          </div>
          <p v-if="listError" class="feedback-list-error" role="alert">{{ listError }} <button class="feedback-secondary" @click="loadList">重试</button></p>
          <div v-if="!loading && !listError && !tickets.length" class="feedback-empty">
            <MessageSquare :size="32" /><h3>{{ query ? '没有找到匹配的反馈' : '还没有提交过反馈' }}</h3>
            <p>{{ query ? '试试其他关键词或完整编号' : '提交后会生成编号，方便查看进度和在群里跟进。' }}</p>
            <button v-if="!query" class="feedback-secondary" @click="openForm">提交第一条反馈</button>
          </div>
          <button v-for="ticket in tickets" :key="ticket.number" class="feedback-row" :disabled="loading" @click="emit('ticket', ticket.number)">
            <div><div class="row-meta"><span>{{ ticket.number }}</span><span>{{ feedbackCategory[ticket.category] || ticket.category }}</span><span v-if="hasUnreadFeedback(ticket)" class="feedback-unseen">有新回复</span></div><h3>{{ ticket.title }}</h3><p>{{ ticket.fixedVersion ? '修复版本 ' + ticket.fixedVersion : '更新于 ' + new Date(ticket.updatedAt).toLocaleString('zh-CN', { hour12: false }) }}</p></div>
            <span class="feedback-status" :class="feedbackStatusTone(ticket.status)">{{ feedbackStatus[ticket.status] || ticket.status }}</span><ChevronRight :size="17" />
          </button>
        </div>
      </section>
      <div v-if="total > 20" class="list-toolbar"><button class="feedback-secondary" :disabled="page===1 || loading" @click="page--;loadList()">上一页</button><span>第 {{ page }} 页 · 共 {{ total }} 条</span><button class="feedback-secondary" :disabled="page*20>=total || loading" @click="page++;loadList()">下一页</button></div>
    </template>

    <section v-else class="feedback-card feedback-detail">
      <p v-if="detailLoading && !selected" role="status">正在读取反馈详情…</p>
      <p v-if="detailError && !selected" class="feedback-state" role="alert">{{ detailError }} <button class="btn" :disabled="actionBusy || detailLoading" @click="loadDetail()">重试</button></p>
      <template v-if="selected">
        <header>
          <div class="row-meta">
            <span>{{ selected.number }}</span>
            <span>{{ feedbackCategory[selected.category] || selected.category }}</span>
            <span class="feedback-status" :class="feedbackStatusTone(selected.status)">{{ feedbackStatus[selected.status] || selected.status }}</span>
          </div>
          <h2>{{ selected.title }}</h2>
        </header>
        <section class="detail-section">
          <h3>问题描述</h3><p class="description">{{ selected.description }}</p>
        </section>
        <section v-if="selected.attachments?.length" class="detail-section">
          <h3>问题附件 · {{ selected.attachments.length }} 个</h3><FeedbackAttachments :attachments="selected.attachments" />
        </section>
        <section v-if="selected.reproductionSteps" class="detail-section">
          <h3>复现步骤</h3><p class="description">{{ selected.reproductionSteps }}</p>
        </section>
        <section class="detail-section" aria-labelledby="feedback-progress-title">
          <div class="feedback-progress-heading">
            <h3 id="feedback-progress-title">处理进度</h3>
            <button type="button" class="plain-icon-button" :aria-label="detailLoading ? '正在刷新进度' : '刷新进度'" :title="detailLoading ? '正在刷新进度' : '刷新进度'" :aria-busy="detailLoading" :disabled="detailLoading || actionBusy" @click="loadDetail(true)">
              <RefreshCw :size="15" :class="{ 'spin-icon': detailLoading }" aria-hidden="true" />
            </button>
          </div>
          <p v-if="selected.fixedVersion">修复版本：{{ selected.fixedVersion }}</p>
          <p v-if="detailError" class="feedback-state" role="alert">{{ detailError }} <button class="btn" :disabled="actionBusy || detailLoading" @click="loadDetail()">重试</button></p>
          <ol class="feedback-timeline">
            <li v-for="event in events" :key="event.id" :class="{ 'is-latest': event.id === latestEvent }">
              <div class="feedback-event-heading">
                <span v-if="event.id === latestEvent" class="feedback-latest">最新</span>
                <strong :class="'is-' + event.actorType">{{ event.actorType === "admin" ? "管理员" : event.actorType === "user" ? "我" : "系统" }}</strong>
                <span v-if="event.toStatus" class="feedback-status" :class="feedbackStatusTone(event.toStatus)">{{ feedbackStatus[event.toStatus] || event.toStatus }}</span>
                <span v-else class="feedback-reply-kind">补充回复</span>
              </div>
              <p><time :datetime="event.createdAt">{{ new Date(event.createdAt).toLocaleString("zh-CN", { hour12: false }) }}</time><span v-if="event.fixedVersion"> · 修复版本 {{ event.fixedVersion }}</span></p>
              <p v-if="event.content" class="description">{{ event.content }}</p>
              <FeedbackAttachments v-if="event.attachments?.length" :attachments="event.attachments" />
            </li>
          </ol>
          <div v-if="(selected.eventTotal || 0)>10" class="pager"><button class="btn" :disabled="eventPage===1 || detailLoading || actionBusy" @click="eventPage--;loadDetail()">上一页</button><span>第 {{ eventPage }} 页</span><button class="btn" :disabled="eventPage*10>=(selected.eventTotal || 0) || detailLoading || actionBusy" @click="eventPage++;loadDetail()">下一页</button></div>
        </section>
        <section class="detail-section"><h3>补充说明</h3>
          <textarea v-model="message" aria-label="补充说明" rows="3" maxlength="3000" :disabled="actionBusy" placeholder="补充问题情况，请勿填写训练记录、个人信息或账号密钥" />
          <FeedbackAttachmentPicker v-model="messageAttachments" :disabled="actionBusy" />
          <div class="actions"><button class="btn" :disabled="actionBusy || detailLoading || (!message.trim() && !messageAttachments.length)" @click="updateFeedback('message')">{{ actionBusy ? "发送中…" : "发送补充" }}</button>
            <button v-if="selected.status === 'released_pending_verification'" class="btn primary" :disabled="actionBusy || detailLoading || !!messageAttachments.length" @click="updateFeedback('confirm')">确认已解决</button>
            <button v-if="['released_pending_verification','resolved'].includes(selected.status)" class="btn" :disabled="actionBusy || detailLoading || !message.trim() || !!messageAttachments.length" @click="updateFeedback('reopen')">仍未解决</button>
          </div>
        </section>
        <details v-if="selected.environment" class="environment-info detail-section"><summary>提交时的环境信息</summary><dl><div v-for="item in feedbackSnapshotDisplay(selected.environment)" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div></dl></details>
        <footer class="feedback-follow"><span>请通过反馈编号跟进问题；如需紧急了解处理进展，可在 QQ 群发送此编号进行跟进。</span>
          <button class="btn" @click="copyNumber"><Copy :size="15" />复制编号</button>
        </footer>
      </template>
    </section>
    <div v-if="statusText && !modal" class="toast" role="status">{{ statusText }}</div>
    <Teleport to="body">
      <dialog v-if="modal" v-dialog-focus class="dialog-backdrop feedback-overlay" aria-labelledby="feedback-modal-title" @click.self="closeModal" @cancel.prevent="closeModal">
        <section class="feedback-modal">
          <span class="sheet-grabber" aria-hidden="true"></span>
          <header class="modal-heading"><div><h3 id="feedback-modal-title">{{ modal === 'form' ? '提交反馈' : '提交成功' }}</h3><p>{{ modal === 'form' ? '描述问题，让我们更好地了解你的想法' : '请保存反馈编号，便于后续跟进' }}</p></div><button class="modal-close" :disabled="submitting" aria-label="关闭反馈弹窗" @click="closeModal"><X :size="20" /></button></header>
      <form v-if="modal === 'form'" class="feedback-form" @submit.prevent="submit">

        <div class="feedback-form-body">
        <fieldset class="feedback-fields" :disabled="submitting">
        <fieldset><legend>反馈类型</legend><div class="type-options"><button v-for="kind in feedbackTypes" :key="kind.label" type="button" :aria-pressed="category === kind.value" @click="category = kind.value"><component :is="kind.icon" :size="15" aria-hidden="true" /><span>{{ kind.label }}</span></button></div></fieldset>
        <label>问题标题 <span class="required" aria-hidden="true">*</span><input v-model="title" maxlength="80" required placeholder="用一句话概括问题或建议" /></label>
        <label>详细描述 <span class="required" aria-hidden="true">*</span><textarea v-model="description" rows="4" maxlength="3000" required placeholder="具体遇到了什么？期望是什么？请勿填写训练记录、个人信息或账号密钥。" /></label>
        <FeedbackAttachmentPicker v-model="attachments" :disabled="submitting" />
        <details v-if="category === 'problem'" class="environment-preview"><summary>复现步骤 <span>选填</span></summary><label><span class="optional">描述操作顺序</span><textarea v-model="steps" rows="2" maxlength="2000" placeholder="例如：打开哪个页面，进行了什么操作……" /></label></details>
        <details class="environment-info" aria-label="随反馈附带的信息" :aria-busy="environmentLoading">
          <summary>随反馈附带的信息<span class="environment-subtitle">附带版本与运行环境，便于定位问题，不包含训练记录、账号或密钥。</span></summary>
          <p v-if="environmentLoading" role="status">正在读取运行环境…</p>
          <p v-if="environmentFailed" role="status">应用环境读取失败，可重试或继续填写。<button type="button" @click="loadEnvironment">重试</button></p>
          <dl><div v-for="item in feedbackSnapshotDisplay(environment)" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div></dl>
        </details>
        <p v-if="error" role="alert">{{ error }}</p>
        </fieldset>
        </div>
        <footer class="modal-footer"><span>提交前请确认附件已遮挡隐私信息</span><div class="modal-actions"><button type="button" class="feedback-secondary" :disabled="submitting" @click="closeModal">取消</button><button type="submit" class="feedback-primary" :disabled="environmentLoading || submitting">{{ submitting ? '正在提交…' : '提交反馈' }}<ChevronRight :size="16" /></button></div></footer>
      </form>
      <section v-else class="success-card">
        <div class="success-icon"><Check :size="28" /></div><h3 ref="successHeading" tabindex="-1">反馈已提交</h3><p>可以凭此编号在群里询问或跟进。</p>
        <div class="number-box"><span>反馈编号</span><strong class="number">{{ created }}</strong><button class="feedback-secondary" @click="copyNumber"><Copy :size="15" />复制编号</button></div>
        <p v-if="statusText" role="status">{{ statusText }}</p>
        <button class="feedback-primary" @click="viewSubmitted">查看进度<ChevronRight :size="16" /></button>
      </section>
        </section>
      </dialog>
    </Teleport>
  </main>
</template>

<style scoped>
.board-head.feedback-page-heading { justify-content: flex-start; align-items: center; flex-wrap: nowrap; gap: 10px; }
.feedback-page-heading > .icon-btn { flex: 0 0 40px; width: 40px; height: 40px; border-radius: var(--radius); }
.feedback-page-heading h1 { margin: 0; font-size: 18px; line-height: 1.3; letter-spacing: -.02em; }
.feedback-page-heading p { margin: 5px 0 0; font-size: 13px; line-height: 1.6; }
.feedback-page, .feedback-overlay { --fill-2:var(--surface-soft); --ink:var(--text); --brand-strong:var(--brand-deep); }
.feedback-page h2, .feedback-page h3 { margin: 0; }
.feedback-card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; min-width: 0; }
.feedback-status {
  display: inline-block;
  padding: 5px 9px;
  border-radius: 6px;
  color: var(--muted);
  background: var(--surface-soft);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
}
.feedback-status.is-received { color: #35678a; background: #e2eef6; }
.feedback-status.is-active, .feedback-status.is-done { color: var(--brand-deep); background: var(--brand-soft); }
.feedback-status.is-attention { color: #805315; background: #fbefd9; }
.feedback-back { display: inline-flex; align-self: flex-start; align-items: center; gap: 7px; padding: 4px 0; border: 0; background: transparent; color: var(--muted); font-size: 12px; }
.feedback-card.feedback-detail { padding: 26px; border-radius: 18px; }
.feedback-detail > header { min-width: 0; display: grid; gap: 8px; }
.feedback-detail .row-meta { align-items: center; }
.feedback-detail .row-meta > .feedback-status { margin-left: auto; }
.feedback-detail h2, .feedback-detail h3 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
.feedback-detail h2 { line-height: 1.6; }
.feedback-detail .detail-section { margin-top: 26px; min-width: 0; }
.feedback-detail p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.8; overflow-wrap: anywhere; }
.feedback-detail .detail-section > p { margin-top: 10px; }
.feedback-detail .description { white-space: pre-wrap; }
.feedback-detail .feedback-state { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; color: var(--danger); }
.feedback-detail .feedback-progress-heading { display: flex; align-items: center; gap: 6px; }
.feedback-progress-heading .plain-icon-button {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--muted);
  background: transparent;
}
.plain-icon-button:not(:disabled):hover { color: var(--brand-deep); background: var(--brand-soft); }
.feedback-timeline { margin: 18px 0 24px; padding: 0 0 0 18px; border-left: 2px solid var(--brand-soft); list-style: none; }
.feedback-timeline > li { position: relative; min-width: 0; margin-bottom: 20px; }
.feedback-timeline > li::before {
  content: "";
  position: absolute;
  top: 5px;
  left: -24px;
  width: 10px;
  height: 10px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: #b6c7b7;
}
.feedback-timeline > .is-latest {
  margin-bottom: 16px;
  padding: 10px 12px 2px;
  border: 1px solid var(--brand-soft);
  border-radius: 12px;
  background: var(--surface-soft);
}
.feedback-timeline > .is-latest::before {
  top: 16px;
  left: -25px;
  width: 12px;
  height: 12px;
  background: var(--brand);
  box-shadow: 0 0 0 4px var(--brand-soft);
}
.feedback-event-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.feedback-event-heading strong { font-size: 14px; font-weight: 600; }
.feedback-event-heading .is-admin { color: var(--brand-deep); }
.feedback-event-heading .is-user, .feedback-reply-kind { color: var(--muted); }
.feedback-event-heading .is-system { color: #35678a; }
.feedback-latest { padding: 2px 8px; border-radius: 999px; color: #fff; background: var(--action); font-size: 12px; font-weight: 600; }
.feedback-reply-kind { font-size: 12px; }
.feedback-detail textarea { display: block; width: 100%; margin: 12px 0; padding: 12px; border: 1px solid var(--line); border-radius: 10px; color: var(--text); background: var(--surface); font: inherit; resize: vertical; }
.feedback-detail .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.feedback-detail .btn { min-height: 40px; padding: 0 15px; justify-content: center; border-radius: 10px; font-size: 14px; }
.feedback-detail .pager { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-top: 12px; font-size: 12px; }
.feedback-detail .environment-info { padding: 11px 12px; border: 0; border-radius: 10px; background: var(--surface-soft); font-size: 12px; }
.feedback-detail .environment-info dl { gap: 12px 20px; margin: 14px 0; }
.feedback-detail .environment-info dd { margin: 4px 0 0; }
.feedback-follow { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding-top: 18px; border-top: 1px solid var(--line); }
.feedback-follow > span { min-width: 0; font-size: 12px; color: var(--muted); line-height: 1.7; overflow-wrap: anywhere; }
.feedback-follow > button { flex-shrink: 0; }
@media (max-width: 600px) {
  .feedback-page-heading h1 { font-size: 16px; }
  .feedback-page-heading p { font-size: 12px; }
  .feedback-card.feedback-detail { padding: 20px 16px; }
  .feedback-detail .actions > .btn { min-height: 44px; flex: 1 1 auto; }
  .feedback-follow { align-items: stretch; flex-direction: column; }
}
@media (max-width: 360px) {
  .feedback-detail .environment-info dl { grid-template-columns: 1fr; }
}
details { font-size: 13px; background: var(--surface-soft); border-radius: 8px; padding: 9px 12px; }
summary { cursor: pointer; }
dl { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; }
dt, dd { margin: 0; overflow-wrap: anywhere; }
dt { color: var(--muted); }

.feedback-hero { display: flex; align-items: center; gap: 18px; padding: 26px; border: 1px solid var(--brand-soft); border-radius: 18px; background: var(--surface-soft); }
.hero-symbol, .success-icon { display: grid; place-items: center; flex-shrink: 0; width: 54px; height: 54px; border-radius: 17px; color: var(--brand-deep); background: var(--brand-soft); }
.feedback-hero > div:nth-child(2) { flex: 1; min-width: 0; }
.feedback-hero h2, .feedback-row h3, .feedback-empty h3, .feedback-modal h3 { margin: 0; font-size: 16px; line-height: 1.6; }
.feedback-hero p, .feedback-row p, .feedback-empty p, .feedback-modal p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.8; }
.feedback-hero p { margin-top: 5px; }
.feedback-primary, .feedback-secondary { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 40px; padding: 0 15px; border-radius: 10px; font-size: 14px; font-weight: 600; white-space: nowrap; }
.feedback-primary { border: 1px solid var(--action); background: var(--action); color: white; }
.feedback-primary:hover { border-color: var(--brand-deep); background: var(--brand-deep); }
.feedback-primary:disabled { opacity: .6; cursor: wait; }
.feedback-secondary { border: 1px solid var(--line); color: var(--text); background: var(--surface); }
.feedback-page .feedback-list { overflow: hidden; border-radius: 18px; }
.feedback-page .feedback-list-title { margin: 0; font-size: 14px; }
.feedback-list-title span { margin-left: 6px; color: var(--muted); font-size: 12px; font-weight: 400; }
.list-toolbar, .feedback-list-error { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 22px; }
.list-toolbar { border-bottom: 1px solid var(--line); }
.feedback-search { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 9px 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface-soft); color: var(--muted); }
.feedback-search:focus-within { border-color: var(--brand-deep); background: var(--surface); box-shadow: 0 0 0 3px var(--brand-soft); }
.feedback-search input { width: 160px; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text); font-size: 14px; }
.feedback-list-body { position: relative; }
.feedback-list-loading { position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; cursor: progress; }
.feedback-list-loading.is-refreshing { background: color-mix(in srgb, var(--surface) 75%, transparent); }
.feedback-list-loading > span { display: inline-flex; align-items: center; gap: 9px; padding: 12px 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); box-shadow: var(--shadow); color: var(--muted); font-size: 12px; }
.feedback-list-loading svg { flex-shrink: 0; color: var(--brand-deep); }
.feedback-skeleton-row, .feedback-row { display: flex; align-items: center; gap: 18px; padding: 22px; border: 0; border-bottom: 1px solid var(--line); }
.feedback-skeleton-row:last-child, .feedback-row:last-child { border-bottom: 0; }
.feedback-skeleton-row { min-height: 114px; }
.feedback-skeleton-row > div { display: grid; gap: 12px; flex: 1; min-width: 0; }
.feedback-skeleton-row span { display: block; height: 12px; border-radius: 5px; background: var(--surface-soft); animation: feedback-skeleton-pulse 1.4s ease-in-out infinite; }
.skeleton-meta { width: min(100px,50%); }
.skeleton-title { width: 55%; }
.skeleton-description { width: 75%; }
.feedback-skeleton-row .skeleton-status { width: 62px; height: 26px; }
@keyframes feedback-skeleton-pulse { 50% { opacity: .45; } }
.spin-icon { animation: feedback-spin 1s linear infinite; }
@keyframes feedback-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .feedback-skeleton-row span, .spin-icon { animation: none; } }
.feedback-empty { display: grid; justify-items: center; gap: 12px; padding: 55px 20px; text-align: center; }
.feedback-empty > svg, .feedback-row > svg { color: var(--muted); flex-shrink: 0; }
.feedback-row { width: 100%; background: transparent; text-align: left; }
.feedback-row:hover { background: var(--surface-soft); }
.feedback-row:disabled { cursor: progress; }
.feedback-row > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.feedback-row h3 { margin: 6px 0; }
.row-meta { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); font-size: 12px; }
.feedback-unseen { padding: 2px 8px; border-radius: 999px; background: #fff2d9; color: #875212; font-weight: 600; }

.feedback-overlay { flex-direction: row; justify-content: center; padding: 24px; background: rgba(28,32,28,.45); text-align: left; }
.feedback-overlay > .feedback-modal { display: flex; flex-direction: column; width: min(600px,100%); max-height: calc(100vh - 48px); max-height: calc(100dvh - 48px); margin: 0; overflow: hidden; border: 1px solid var(--line); border-radius: 20px; color: var(--text); background: var(--surface); box-shadow: var(--shadow); }
.modal-heading, .modal-footer { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-shrink: 0; }
.modal-heading { padding: 16px 20px; border-bottom: 1px solid var(--line); }
.modal-heading p { margin-top: 4px; }
.modal-close { display: grid; place-items: center; flex-shrink: 0; width: 36px; height: 36px; border: 0; border-radius: 10px; color: var(--muted); background: var(--surface-soft); }
.feedback-form { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.feedback-form-body { padding: 18px 20px; min-height: 0; flex: 1; overflow-y: auto; overscroll-behavior: contain; }
.feedback-fields { display: grid; gap: 14px; min-width: 0; }
.feedback-form fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.feedback-form label, .feedback-form legend { font-size: 12px; font-weight: 600; }
.feedback-form legend { margin-bottom: 7px; }
.type-options { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 4px; padding: 3px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); }
.type-options button { display: flex; align-items: center; justify-content: center; gap: 5px; min-height: 34px; padding: 5px 4px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--muted); font-size: 12px; }
.type-options button[aria-pressed=true] { color: var(--brand-deep); background: var(--surface); border-color: var(--brand-soft); font-weight: 600; }
.type-options svg { flex-shrink: 0; }
.feedback-form input, .feedback-form textarea { display: block; width: 100%; margin-top: 6px; padding: 9px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; font-weight: 400; line-height: 1.6; }
.feedback-form textarea { resize: vertical; }
.feedback-form details { padding: 11px 12px; border-radius: 10px; font-size: 12px; }
.feedback-form details label { display: block; margin-top: 8px; }
.feedback-form .optional, .environment-preview summary span, .environment-subtitle { color: var(--muted); font-weight: 400; }
.environment-subtitle { display: block; margin-top: 6px; line-height: 1.7; }
.environment-info button { margin-left: 6px; padding: 4px; border: 0; color: var(--brand-deep); background: transparent; }
.feedback-form .required, .feedback-form p[role=alert] { color: var(--danger); }
.modal-footer { padding: 12px 20px; border-top: 1px solid var(--line); }
.modal-footer > span, .number-box > span { color: var(--muted); font-size: 12px; }
.modal-actions { display: flex; gap: 10px; }
.success-card, .number-box { display: grid; justify-items: center; text-align: center; }
.success-card { gap: 16px; padding: 40px 24px max(24px,env(safe-area-inset-bottom)); overflow-y: auto; }
.number-box { gap: 12px; width: min(100%,320px); padding: 24px; border-radius: 14px; background: var(--surface-soft); }
.number-box strong { -webkit-user-select: all; user-select: all; font-size: 28px; letter-spacing: .05em; }
@media (max-width: 760px), (pointer: coarse) {
  .feedback-overlay { align-items: flex-end; padding: 0; }
  .feedback-overlay > .feedback-modal { width: 100%; max-height: 98vh; max-height: 98dvh; border: 0; border-radius: 20px 20px 0 0; }
  .sheet-grabber { flex-shrink: 0; width: 36px; height: 4px; margin: 8px auto 2px; border-radius: 99px; background: var(--line); }
  .modal-heading { padding: 12px 16px 14px; }
  .feedback-form-body { padding: 16px; }
  .modal-footer { padding: 10px 16px max(10px,env(safe-area-inset-bottom)); }
  .modal-actions > button { flex: 1; min-height: 44px; }
}
@media (max-width: 600px) {
  .feedback-hero { flex-wrap: wrap; padding: 20px; gap: 12px; }
  .hero-symbol { display: none; }
  .feedback-hero > div:nth-child(2), .feedback-row > div { flex-basis: 100%; }
  .list-toolbar, .modal-footer { flex-direction: column; align-items: stretch; }
  .list-toolbar { padding: 14px; }
  .feedback-search input { width: 100%; }
  .feedback-row { flex-wrap: wrap; padding: 18px 14px; gap: 10px; }
  .feedback-row > svg { margin-left: auto; }
}

</style>
