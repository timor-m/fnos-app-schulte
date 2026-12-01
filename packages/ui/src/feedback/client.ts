import { apiUrl } from "../game/api";

export type FeedbackImage = { id: number; mimeType?: string };
type FeedbackEvent = { id: number; actorType: string; content: string; toStatus?: string; fixedVersion?: string; createdAt: string; attachments?: FeedbackImage[] };
export type FeedbackTicket = {
  number: string; title: string; category: string; status: string; version: number; createdAt: string; updatedAt: string;
  fixedVersion?: string | null; description?: string; reproductionSteps?: string; attachments?: FeedbackImage[];
  events?: FeedbackEvent[]; eventTotal?: number; environment?: Environment;
};
export type Environment = Record<string, Record<string, unknown>>;
export const feedbackStatus: Record<string, string> = {
  received: "已收到", needs_info: "待补充", confirmed: "已确认", in_progress: "处理中",
  fixed_pending_release: "已修复，待发布", released_pending_verification: "已发布，待验证", resolved: "已解决", closed: "已关闭"
};
export const feedbackCategory: Record<string, string> = { problem: "使用问题", suggestion: "功能建议", other: "其他反馈" };
export const ticketNumberPattern = /^(?:[BSO]\d{4,20}|FB-\d{4}-\d{6,20})$/i;

export function feedbackStatusTone(status: string) {
  if (["needs_info", "released_pending_verification"].includes(status)) return "is-attention";
  if (["confirmed", "in_progress", "fixed_pending_release"].includes(status)) return "is-active";
  if (status === "resolved") return "is-done";
  return status === "closed" ? "is-closed" : "is-received";
}

export function feedbackImageUrl(file: FeedbackImage) {
  return Number.isSafeInteger(file.id) && file.id > 0 ? apiUrl("feedback/attachments/" + file.id) : "";
}

export function feedbackSnapshotDisplay(snapshot: Environment = {}) {
  const labels: Record<string, string> = { version: "应用版本", type: "部署环境", accessMode: "接入方式", platform: "服务端系统", arch: "架构", nodeVersion: "Node.js" };
  return Object.values(snapshot).flatMap(group => Object.entries(group)
    .filter(([key]) => labels[key])
    .map(([key, value]) => ({ label: labels[key], value: value == null ? "未获取" : String(value) })));
}

export async function requestFeedback<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.method === "POST") headers.set("x-schulte-request", "1");
  if (typeof init?.body === "string") headers.set("content-type", "application/json");
  let response: Response;
  try { response = await fetch(apiUrl("feedback/" + path), { ...init, headers }); }
  catch { throw new Error("无法连接服务器，请检查 fnOS 网关或应用服务状态"); }
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok === false) {
    const fallbacks: Record<number, string> = {
      401: "请先登录后再操作",
      403: "当前账号没有权限执行该操作",
      404: "请求的接口不存在，请检查应用版本是否匹配"
    };
    const fallback = fallbacks[response.status] || (response.status >= 500 ? "服务器暂时不可用，请稍后重试" : "请求失败");
    const message = payload?.error?.message || payload?.statusMessage || payload?.message || fallback + "（HTTP " + response.status + "）";
    throw Object.assign(new Error(message), { status: response.status });
  }
  if (payload?.ok !== true || !("data" in payload)) throw new Error("接口未返回有效数据");
  return payload.data as T;
}

export function operationKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, "0")).join("");
}
