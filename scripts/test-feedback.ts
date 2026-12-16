import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// CI 的 Node 会对 node:sqlite 输出实验警告，测试断言启动日志为空，先抑制。
process.env.NODE_NO_WARNINGS = "1";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mockEvent } from "h3";
import route from "../packages/server/routes/api/feedback/[...path]";
import sessionRoute from "../packages/server/routes/api/session.get";
import { login, changePassword } from "../packages/server/services/auth";
import csrf from "../packages/server/middleware/02-csrf";
import { getDb } from "../packages/server/services/db";
import feedbackStartup from "../packages/server/plugins/feedback-startup";

const dir = mkdtempSync(join(tmpdir(), "schulte-feedback-test-"));
process.env.STORAGE_DIR = dir;
process.env.NODE_ENV = "production";
process.env.FNOS_SOCKET_PATH = "/test/socket";
process.env.TRIM_SYS_MACHINE_ID = "test-machine-abc";
delete process.env.AUTH_MODE;
delete process.env.VITE_DEV_SERVER_URL;
const upstream: Array<{ url: string; headers: Headers; body?: BodyInit | null }> = [];
let answer = () => Response.json({ success: true, data: { items: [], total: 0 } });
const savedFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  upstream.push({ url: String(input), headers: new Headers(init?.headers), body: init?.body });
  return answer();
};

const savedWarn = console.warn;
const savedError = console.error;
const startupLogs: unknown[][] = [];
console.warn = (...args) => {
  // node:sqlite 的实验警告不属于启动日志，过滤掉。
  if (String(args[0]).includes("ExperimentalWarning: SQLite")) return;
  startupLogs.push(args);
};
console.error = (...args) => { startupLogs.push(args); };
answer = () => Response.json({ success: false }, { status: 500 });
feedbackStartup();
for (let i = 0; i < 50 && upstream.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 10));
await new Promise(resolve => setTimeout(resolve, 0));
console.warn = savedWarn;
console.error = savedError;
answer = () => Response.json({ success: true, data: { items: [], total: 0 } });
assert.equal(upstream.length, 1);
assert.equal(upstream[0].url, "https://gateway.lby.link/apps/v1/feedbacks?page=1&pageSize=1");
assert.deepEqual(startupLogs, []);

async function call(path: string, body?: object | FormData, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...extraHeaders };
  if (process.env.FNOS_SOCKET_PATH && !("x-trim-userid" in headers)) headers["x-trim-userid"] = "test-user";
  if (body) {
    Object.assign(headers, { origin: "https://nas.example", "x-schulte-request": "1", "idempotency-key": "test-retry-key", ...extraHeaders });
    if (!(body instanceof FormData)) headers["content-type"] = "application/json";
  }
  const event = mockEvent("http://internal.test/api/feedback/" + path, { method: body ? "POST" : "GET", headers,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  event.context.params = { path: path.split("?")[0] };
  await csrf(event);
  const result = await route(event);
  return { status: event.res.status, result: result as any };
}

try {
  const page = await call("tickets?page=1&pageSize=20");
  assert.deepEqual(page.result, { ok: true, data: { items: [], total: 0 } });
  assert.equal(upstream.at(-1)?.url, "https://gateway.lby.link/apps/v1/feedbacks?page=1&pageSize=20");
  const headers = upstream.at(-1)!.headers;
  assert.equal(headers.get("x-app-id"), "fnos-app-schulte");
  assert.equal(headers.get("x-device-id"), "test-machine-abc");
  assert.equal(headers.has("x-client-id"), false);
  assert.equal(headers.has("x-debug"), false);
  assert.equal(getDb().prepare("SELECT count(*) AS n FROM feedback_installation").get()?.n, 0);

  const data = { category: "problem", title: "步骤测试", description: "临时模拟反馈", attachmentIds: [7] };
  await call("tickets", data);
  assert.equal(upstream.at(-1)?.headers.get("idempotency-key"), "test-retry-key");
  const forwarded = JSON.parse(String(upstream.at(-1)?.body));
  assert.equal(forwarded.environment.deployment.type, "fnos");
  assert.equal(forwarded.title, data.title);
  assert.equal(forwarded.appKey, undefined);

  answer = () => Response.json({ success: true, data: { id: 7 } });
  const form = new FormData();
  form.set("file", new File(["fixture"], "upload.png", { type: "image/png" }));
  assert.deepEqual((await call("upload", form)).result.data, { id: 7 });
  assert.equal(upstream.at(-1)?.url.endsWith("/feedback-attachments"), true);
  assert.deepEqual([...(upstream.at(-1)?.body as FormData).keys()], ["file"]);
  assert.equal(((upstream.at(-1)?.body as FormData).get("file") as File).name, "attachment.png");
  await call("tickets/B0001/messages", { content: "", attachmentIds: [7] });
  assert.equal(upstream.at(-1)?.url.endsWith("/feedbacks/B0001/messages"), true);
  await call("tickets/B0001/resolution", { action: "confirm", expectedVersion: 3 });
  assert.equal(upstream.at(-1)?.url.endsWith("/feedbacks/B0001/resolution"), true);
  answer = () => new Response("fixture", { headers: { "content-type": "application/pdf" } });
  const file = (await call("attachments/7")).result as Response;
  assert.equal(file.headers.get("content-type"), "application/pdf");
  assert.equal(await file.text(), "fixture");
  const beforeRejected = upstream.length;
  assert.equal((await call("tickets", { ...data, appKey: "unknown" })).status, 400);
  assert.equal((await call("tickets", { ...data, attachmentIds: [0] })).status, 400);
  assert.equal((await call("tickets/B0001/messages", { content: "" })).status, 400);
  assert.equal((await call("tickets", undefined, { "x-trim-userid": "" })).status, 401);
  await assert.rejects(call("tickets", data, { "sec-fetch-site": "cross-site" }), /反馈请求来源无效/);
  assert.equal(upstream.length, beforeRejected);

  delete process.env.TRIM_SYS_MACHINE_ID;
  answer = () => Response.json({ success: false, message: "private upstream diagnostic" }, { status: 500 });
  const unavailable = await call("tickets");
  assert.equal(unavailable.status, 502);
  assert.equal(unavailable.result.error.message, "反馈服务暂不可用，请稍后重试");
  const fallback = upstream.at(-1)!.headers;
  assert.equal(fallback.has("x-device-id"), false);
  assert.match(fallback.get("x-client-id") || "", /^[A-Za-z0-9_-]{43}$/);
  await call("tickets");
  assert.equal(upstream.at(-1)?.headers.get("x-client-id"), fallback.get("x-client-id"));
  answer = () => Response.json({ success: false, message: "应用不存在" }, { status: 404 });
  const unregistered = await call("tickets");
  assert.equal(unregistered.status, 502);
  assert.match(unregistered.result.error.message, /舒尔特训练尚未在反馈服务登记/);

  // npm run dev sets the Vite proxy URL without explicitly setting NODE_ENV.
  delete process.env.NODE_ENV;
  delete process.env.FNOS_SOCKET_PATH;
  process.env.WEB_PORT = "3334";
  process.env.VITE_DEV_SERVER_URL = "http://127.0.0.1:3334";
  const sessionUrl = "http://internal.test/api/session";
  const devSession = await sessionRoute(mockEvent(sessionUrl));
  assert.equal(devSession.data.authMode, "development");
  assert.equal(devSession.data.uid, "local-guest");
  const devEnvironment = await call("environment");
  assert.deepEqual(devEnvironment.result.data.deployment, { type: "development", accessMode: "port" });
  answer = () => Response.json({ success: true, data: { items: [], total: 0 } });
  assert.equal((await call("tickets")).result.ok, true);
  assert.equal(upstream.at(-1)?.headers.get("x-debug"), "1");
  answer = () => Response.json({ success: true, data: { number: "B0002" } });
  const submitted = await call("tickets", data, { origin: process.env.VITE_DEV_SERVER_URL });
  assert.equal(submitted.result.data.number, "B0002");
  assert.equal(JSON.parse(String(upstream.at(-1)?.body)).environment.deployment.type, "development");
  assert.equal(upstream.at(-1)?.headers.get("x-debug"), "1");

  // The installation's explicit auth scheme takes precedence over dev markers.
  process.env.NODE_ENV = "development";
  process.env.FNOS_SOCKET_PATH = "/test/socket";
  process.env.AUTH_MODE = "local";
  assert.equal((await sessionRoute(mockEvent(sessionUrl))).data.authMode, "fnos");
  assert.equal((await call("tickets", undefined, { "x-trim-userid": "" })).status, 401);
  assert.equal((await call("tickets")).result.ok, true);
  assert.equal(upstream.at(-1)?.headers.has("x-debug"), false);

  delete process.env.FNOS_SOCKET_PATH;
  const dockerSession = await sessionRoute(mockEvent(sessionUrl));
  assert.equal(dockerSession.data.authMode, "local");
  assert.equal(dockerSession.data.authenticated, false);
  const beforeAnonymous = upstream.length;
  assert.equal((await call("tickets")).status, 401);
  assert.equal(upstream.length, beforeAnonymous);

  // Use the application login and password change to create a real session in the test database.
  const initialLogin = mockEvent(sessionUrl);
  assert.equal(login(initialLogin, "admin", "admin"), true);
  const initialCookie = initialLogin.res.headers.getSetCookie()[0].split(";", 1)[0];
  const testPassword = randomBytes(18).toString("hex");
  changePassword(mockEvent(sessionUrl, { headers: { cookie: initialCookie } }), testPassword);
  const signedIn = mockEvent(sessionUrl);
  assert.equal(login(signedIn, "admin", testPassword), true);
  const cookie = signedIn.res.headers.getSetCookie()[0].split(";", 1)[0];
  assert.equal((await sessionRoute(mockEvent(sessionUrl, { headers: { cookie } }))).data.authenticated, true);
  assert.deepEqual((await call("environment", undefined, { cookie })).result.data.deployment, { type: "docker", accessMode: "port" });
  assert.equal((await call("tickets", undefined, { cookie })).result.ok, true);
  assert.equal(upstream.at(-1)?.headers.has("x-debug"), false);

  delete process.env.AUTH_MODE;
  process.env.NODE_ENV = "production";
  assert.equal((await call("environment")).status, 401, "a leftover Vite URL cannot enable production guest access");
  delete process.env.VITE_DEV_SERVER_URL;
  const beforeDirect = upstream.length;
  assert.equal((await call("environment")).status, 401);
  assert.equal((await call("tickets")).status, 401);
  assert.equal(upstream.length, beforeDirect);
  console.log("feedback tests passed: installation identity, deployment access, submission, uploads, timeline and errors");
} finally {
  globalThis.fetch = savedFetch;
  rmSync(dir, { recursive: true, force: true });
}
