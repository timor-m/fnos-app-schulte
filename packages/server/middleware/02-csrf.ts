import { createError, defineEventHandler, getHeader, getRequestURL } from "h3";
import { getAppConfig } from "../utils/runtime-config";

const protectedMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export default defineEventHandler((event) => {
  const url = getRequestURL(event);
  if (!protectedMethods.has(event.method.toUpperCase()) || !url.pathname.includes("/api/")) return;
  const origin = getHeader(event, "origin");
  if (url.pathname.includes("/api/feedback/")) {
    const config = getAppConfig();
    const webPort = process.env.WEB_PORT || Number(config.appPort) + 1;
    const devOrigin = config.authMode === "development" && origin === "http://127.0.0.1:" + webPort;
    const validOrigin = origin && URL.canParse(origin) && /^https?:\/\//.test(origin) && new URL(origin).origin === origin;
    // fnOS rewrites the public authority on its authenticated Unix socket.
    if (!validOrigin || getHeader(event, "x-schulte-request") !== "1" || getHeader(event, "sec-fetch-site") === "cross-site" ||
        (config.accessMode !== "gateway" && !devOrigin && origin !== url.origin)) {
      throw createError({ statusCode: 403, message: "反馈请求来源无效" });
    }
    return;
  }
  if (!origin) return;
  // fnOS 网关（尤其手机 WebView）代理后，内层 requestURL 与公网 origin 天然不同，
  // 与上方 feedback 分支的 gateway 豁免保持一致：只拒绝明确的跨站请求。
  if (getAppConfig().accessMode === "gateway") {
    if (getHeader(event, "sec-fetch-site") === "cross-site" || !URL.canParse(origin)) {
      throw createError({ statusCode: 403, statusMessage: "跨站请求被拒绝" });
    }
    return;
  }
  try {
    if (new URL(origin).origin !== getRequestURL(event).origin) {
      throw createError({ statusCode: 403, statusMessage: "跨站请求被拒绝" });
    }
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) throw error;
    throw createError({ statusCode: 403, statusMessage: "无效的请求来源" });
  }
});
