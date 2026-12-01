import { randomBytes } from "node:crypto";
import { createError } from "h3";
import metadata from "../../../package.json" with { type: "json" };
import template from "../../../template.config.json" with { type: "json" };
import { getAppConfig } from "../utils/runtime-config";
import { getDb } from "./db";

export const fileLimit = 10 * 1024 * 1024;
export const attachmentTypes = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"], ["application/pdf", "pdf"]
]);

function installationHeaders(): Record<string, string> {
  const deviceId = process.env.FNOS_SOCKET_PATH && process.env.TRIM_SYS_MACHINE_ID?.trim();
  if (deviceId && /^[A-Za-z0-9][A-Za-z0-9._+:-]{7,127}$/.test(deviceId) && !/^(.)\1+$/.test(deviceId)) {
    return { "x-device-id": deviceId };
  }
  const db = getDb();
  const lookup = db.prepare("SELECT client_id FROM feedback_installation WHERE id=1");
  let row = lookup.get();
  if (!row) {
    db.prepare("INSERT OR IGNORE INTO feedback_installation(id, client_id) VALUES(1, ?)").run(randomBytes(32).toString("base64url"));
    row = lookup.get();
  }
  if (typeof row?.client_id !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(row.client_id)) {
    throw createError({ statusCode: 500, message: "反馈安装标识无法读取，请联系维护人员" });
  }
  return { "x-client-id": row.client_id };
}

export function feedbackEnvironment() {
  const { accessMode, authMode } = getAppConfig();
  return {
    app: { version: metadata.version },
    deployment: { type: accessMode === "gateway" ? "fnos" : authMode === "local" ? "docker" : "development", accessMode },
    server: { platform: process.platform, arch: process.arch, nodeVersion: process.version }
  };
}

export async function readLimited(body: ReadableStream<Uint8Array> | null, limit: number) {
  const reader = body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw createError({ statusCode: 413, message: "内容超过大小限制" });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  return new Uint8Array(Buffer.concat(chunks));
}

const failureMessages: Record<number, string> = {
  400: "反馈内容不符合要求，请检查填写内容",
  401: "反馈安装身份无法验证，请联系维护人员",
  403: "反馈服务未授权当前应用安装",
  404: "未找到当前应用安装的反馈或附件",
  409: "反馈已有变化，请刷新进度后重试",
  410: "附件已过期，请重新上传",
  413: "附件或反馈内容超过大小限制",
  415: "不支持的附件格式",
  422: "附件无法读取，请检查文件格式或 PDF 密码保护",
  429: "操作过于频繁，请稍后重试"
};

export async function requestFeedbackService(path: string, options: { body?: FormData | string; key?: string; attachment?: boolean } = {}) {
  const headers = new Headers({
    ...installationHeaders(),
    "x-app-id": template.appName,
    "x-version": metadata.version,
    "user-agent": "Schulte/" + metadata.version
  });
  if (getAppConfig().authMode === "development") headers.set("x-debug", "1");
  if (options.key) headers.set("idempotency-key", options.key);
  if (typeof options.body === "string") headers.set("content-type", "application/json");

  let response: Response;
  try {
    response = await fetch("https://gateway.lby.link/apps/v1/" + path, {
      method: options.body === undefined ? "GET" : "POST", headers, body: options.body,
      redirect: "error", signal: AbortSignal.timeout(30_000)
    });
  } catch {
    throw createError({ statusCode: 502, message: "暂时无法连接反馈服务，请稍后重试" });
  }
  if (options.attachment && response.ok) {
    const type = response.headers.get("content-type")?.split(";")[0].trim();
    if (!type || !attachmentTypes.has(type)) {
      await response.body?.cancel();
      throw createError({ statusCode: 502, message: "附件响应格式异常" });
    }
    return new Response(await readLimited(response.body, fileLimit), {
      headers: { "Content-Type": type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
    });
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const unregistered = response.status === 404 && payload?.message === "应用不存在";
    const message = unregistered ? "舒尔特训练尚未在反馈服务登记，请联系维护者" : failureMessages[response.status] || "反馈服务暂不可用，请稍后重试";
    const statusCode = unregistered || response.ok || response.status === 401 || response.status >= 500 ? 502 : response.status;
    throw createError({ statusCode, message });
  }
  return payload.data;
}
