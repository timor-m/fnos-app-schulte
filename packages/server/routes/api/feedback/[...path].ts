import { createError, defineEventHandler, getHeader, getQuery, getRouterParam, setHeader } from "h3";
import { attachmentTypes, feedbackEnvironment, fileLimit, readLimited, requestFeedbackService } from "../../../services/feedback";
import { ok, fail } from "../../../utils/api-response";
import { getIdentity } from "../../../utils/identity";
import { getAppConfig } from "../../../utils/runtime-config";

const ticketPath = /^tickets\/((?:[BSO]\d{4,20}|FB-\d{4}-\d{6,20}))(?:\/(messages|resolution))?$/;
function invalid(message: string): never {
  throw createError({ statusCode: 400, message });
}

function ticketBody(body: Record<string, unknown>, action?: string) {
  const fields = action === "messages" ? ["content", "attachmentIds"] : action === "resolution" ? ["action", "expectedVersion", "content"] : ["title", "category", "description", "reproductionSteps", "attachmentIds"];
  if (Object.keys(body).some(key => !fields.includes(key))) invalid("反馈包含不支持的字段");
  const { attachmentIds = [], content = "", reproductionSteps } = body;
  if (!Array.isArray(attachmentIds) || attachmentIds.length > 5 || attachmentIds.some(id => !Number.isSafeInteger(id) || id < 1)) invalid("附件编号无效");
  if (typeof content !== "string" || content.trim().length > 3000) invalid("补充说明最多 3000 字");
  if (action === "messages") {
    if (!content.trim() && !attachmentIds.length) invalid("请填写补充说明或添加附件");
  } else if (action === "resolution") {
    if (!["reopen", "confirm"].includes(String(body.action)) || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) invalid("反馈版本或操作无效，请刷新进度");
    if (body.action === "reopen" && !content.trim()) invalid("请说明仍未解决的情况");
  } else {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 80 ||
        typeof body.description !== "string" || !body.description.trim() || body.description.trim().length > 3000 ||
        !["problem", "suggestion", "other"].includes(String(body.category))) invalid("请填写分类、1–80 字标题和 1–3000 字描述");
    if (reproductionSteps !== undefined && (typeof reproductionSteps !== "string" || reproductionSteps.trim().length > 2000 || body.category !== "problem")) invalid("仅使用问题可填写最多 2000 字的复现步骤");
    return { ...body, environment: feedbackEnvironment() };
  }
  return body;
}

export default defineEventHandler(async event => {
  setHeader(event, "cache-control", "private, no-store");
  try {
    const config = getAppConfig();
    if (getIdentity(event).guest && config.authMode !== "development") {
      throw createError({ statusCode: 401, message: "请先登录应用" });
    }
    const path = getRouterParam(event, "path") || "";
    const match = ticketPath.exec(path);
    if (event.req.method === "GET") {
      if (path === "environment") return ok(feedbackEnvironment());
      if (/^attachments\/[1-9]\d{0,15}$/.test(path)) {
        return await requestFeedbackService("feedback-attachments/" + path.split("/")[1], { attachment: true });
      }
      if (path !== "tickets" && (!match || match[2])) throw createError({ statusCode: 404, message: "反馈接口不存在" });
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(getQuery(event))) {
        if (typeof value !== "string" || value.length > 120) invalid("查询参数无效");
        if (["page", "pageSize", "eventPage", "eventPageSize"].includes(key)) {
          if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 10000) invalid("分页参数无效");
        } else if (!["q", "number"].includes(key)) invalid("查询参数无效");
        query.set(key, value);
      }
      return ok(await requestFeedbackService("feedbacks" + (match ? "/" + match[1] : "") + (query.size ? "?" + query : "")));
    }
    if (event.req.method !== "POST" || (path !== "upload" && path !== "tickets" && !match?.[2])) throw createError({ statusCode: 404, message: "反馈接口不存在" });
    const key = getHeader(event, "idempotency-key") || "";
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) invalid("缺少有效请求标识");
    const type = getHeader(event, "content-type") || "";
    const bytes = await readLimited(event.req.body, path === "upload" ? fileLimit + 65536 : 65536);
    if (path === "upload") {
      let form: FormData;
      try { form = await new Response(bytes, { headers: { "content-type": type } }).formData(); }
      catch { invalid("附件格式无效"); }
      const file = form.get("file");
      if (!(file instanceof File) || !attachmentTypes.has(file.type) || !file.size || file.size > fileLimit) invalid("请选择 10 MB 以内的 JPG、PNG、WebP 或 PDF");
      const upload = new FormData();
      upload.set("file", file, "attachment." + attachmentTypes.get(file.type));
      const { id } = await requestFeedbackService("feedback-attachments", { body: upload, key });
      return ok({ id });
    }
    if (!type.startsWith("application/json")) invalid("请求格式无效");
    let data;
    try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { invalid("反馈格式无效"); }
    if (!data || typeof data !== "object" || Array.isArray(data)) invalid("反馈格式无效");
    const body = JSON.stringify(ticketBody(data, match?.[2]));
    return ok(await requestFeedbackService("feedbacks" + (match ? "/" + match[1] + "/" + match[2] : ""), { body, key }));
  } catch (cause) {
    const error = cause as { statusCode?: number; message?: string; statusMessage?: string };
    event.res.status = error.statusCode || 500;
    return fail(error.statusCode ? error.statusMessage || error.message || "反馈请求失败" : "反馈服务暂不可用，请稍后重试");
  }
});
