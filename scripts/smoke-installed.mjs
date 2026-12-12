import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 只在临时库写入测试成绩，避免污染本机数据或重复运行时沿用旧记录。
const storage = mkdtempSync(join(tmpdir(), "schulte-smoke-"));
process.env.STORAGE_DIR = storage;
process.on("exit", () => rmSync(storage, { recursive: true, force: true }));

// 模拟 fnOS 网关 Unix socket 模式：网关代理后公网 origin 与内层地址不同，
// CSRF 中间件必须放行（手机 WebView 成绩保存曾因误判 403）。
process.env.FNOS_SOCKET_PATH = join(storage, "app.sock");
process.env.GATEWAY_PREFIX = "/app/fnos-app-schulte";
const { middleware } = await import("../.server-dist/server/index.mjs");

const server = createServer(middleware);
const listen = new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
await listen;
const { port } = server.address();
const base = `http://127.0.0.1:${port}/app/fnos-app-schulte`;
let failures = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL - ${name}: ${error.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

await check("healthz", async () => {
  const res = await fetch(`${base}/healthz`);
  assert(res.ok, `status ${res.status}`);
});

await check("session (fnos mode anonymous)", async () => {
  const res = await fetch(`${base}/api/session`);
  assert(res.ok, `status ${res.status}`);
  const body = await res.json();
  assert(body.ok && body.data.authMode === "fnos" && body.data.authenticated === false, JSON.stringify(body));
});

// 与 packages/shared/levels.ts 的 customId 保持一致（fnv-1a + 规范化 JSON），
// 让本脚本只依赖构建产物，不依赖源码，便于对已部署实例复验。
function canonicalConfig(config) {
  return JSON.stringify({
    shape: config.shape,
    path: config.path ? config.path.map((point) => [Math.round(point.x), Math.round(point.y)]) : null,
    targetCount: config.targetCount,
    distractorCount: config.distractorCount,
    timeLimitMs: config.timeLimitMs,
    ...(config.dynamicSwapMs ? { dynamicSwapMs: config.dynamicSwapMs } : {})
  });
}
function fnv1a(input) {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
const customId = (config) => `c${fnv1a(canonicalConfig(config)).toString(16).padStart(8, "0")}`;
const config = { shape: "petal", path: null, targetCount: 10, distractorCount: 2, timeLimitMs: 60_000 };
const id = customId(config);

await check("share a dynamic level before playing without exposing its alias", async () => {
  const shared = { ...config, dynamicSwapMs: 5000 };
  const sharedId = customId(shared);
  const res = await fetch(`${base}/api/custom-level`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: sharedId, config: { ...shared, name: "本机别名" } })
  });
  assert(res.ok, `status ${res.status}`);
  const level = await (await fetch(`${base}/api/custom-level?id=${sharedId}`)).json();
  assert(level.ok && level.data.name === "" && !("name" in level.data.config)
    && level.data.config.dynamicSwapMs === 5000, JSON.stringify(level));
  const me = await (await fetch(`${base}/api/me`)).json();
  assert(me.ok && me.data.summary.totalPlays === 0, "sharing created a score");
});

await check("submit custom score registers level", async () => {
  const res = await fetch(`${base}/api/records`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      uid: "local-guest", level: 0, ms: 32_000, errors: 1, seed: 1234, playedAt: Date.now(),
      submissionId: "f".repeat(32), custom: id, config, name: "冒烟花瓣关"
    })
  });
  if (!res.ok) throw new Error(`status ${res.status} ${await res.text()}`);
  const body = await res.json();
  assert(body.ok && body.data.isNewBest === true, JSON.stringify(body));
});

await check("submit custom score idempotent replay", async () => {
  const body = {
    uid: "local-guest", level: 0, ms: 32_000, errors: 1, seed: 1234, playedAt: Date.now(),
    submissionId: "f".repeat(32), custom: id, config, name: "x"
  };
  const first = await (await fetch(`${base}/api/records`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  const second = await (await fetch(`${base}/api/records`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  assert(JSON.stringify(first.data) === JSON.stringify(second.data), "replay mismatch");
  assert(second.data.plays === 1, `plays ${second.data.plays}`);
});

await check("rejects mismatched custom id", async () => {
  const res = await fetch(`${base}/api/records`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      uid: "local-guest", level: 0, ms: 30_000, errors: 0, seed: 1, playedAt: Date.now(),
      submissionId: "9".repeat(32), custom: "c00000000", config, name: ""
    })
  });
  assert(res.status === 422, `status ${res.status}`);
});

await check("rejects score over time limit", async () => {
  const res = await fetch(`${base}/api/records`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      uid: "local-guest", level: 0, ms: 70_000, errors: 0, seed: 1, playedAt: Date.now(),
      submissionId: "8".repeat(32), custom: id, config, name: ""
    })
  });
  assert(res.status === 422, `status ${res.status}`);
});

await check("custom level config endpoint", async () => {
  const res = await fetch(`${base}/api/custom-level?id=${id}`);
  assert(res.ok, `status ${res.status}`);
  const body = await res.json();
  assert(body.ok && body.data.name === "" && body.data.config.shape === "petal", JSON.stringify(body));
});

await check("family custom levels list", async () => {
  const res = await fetch(`${base}/api/custom-levels`);
  assert(res.ok, `status ${res.status}`);
  const body = await res.json();
  assert(body.ok && body.data.levels.some((l) => l.id === id && l.name === "" && l.players === 1 && typeof l.config === "object" && l.config.shape === "petal"), JSON.stringify(body));
});

await check("custom leaderboard", async () => {
  const res = await fetch(`${base}/api/leaderboard?custom=${id}`);
  assert(res.ok, `status ${res.status}`);
  const body = await res.json();
  assert(body.ok && body.data.entries.length === 1 && body.data.entries[0].bestMs === 32_000, JSON.stringify(body));
});

await check("system level still records", async () => {
  const res = await fetch(`${base}/api/records`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      uid: "local-guest", level: 5, ms: 15_000, errors: 0, seed: 7, playedAt: Date.now(),
      submissionId: "7".repeat(32)
    })
  });
  if (!res.ok) throw new Error(`status ${res.status} ${await res.text()}`);
});

await check("drawn custom level records and ranks", async () => {
  const drawnConfig = {
    shape: "drawn",
    path: [
      { x: 200, y: 500 }, { x: 500, y: 200 }, { x: 800, y: 500 },
      { x: 500, y: 800 }, { x: 210, y: 505 }
    ],
    targetCount: 8,
    distractorCount: 0,
    timeLimitMs: null
  };
  const drawnId = customId(drawnConfig);
  const res = await fetch(`${base}/api/records`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      uid: "local-guest", level: 0, ms: 21_000, errors: 0, seed: 3, playedAt: Date.now(),
      submissionId: "6".repeat(32), custom: drawnId, config: drawnConfig, name: "手绘菱形"
    })
  });
  if (!res.ok) throw new Error(`status ${res.status} ${await res.text()}`);
  const board = await (await fetch(`${base}/api/leaderboard?custom=${drawnId}`)).json();
  if (!(board.ok && board.data.entries[0]?.bestMs === 21_000)) throw new Error(JSON.stringify(board));
});

await check("gateway proxied origin is not treated as cross-site", async () => {
  const res = await fetch(`${base}/api/records`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://nas.example:5666" },
    body: JSON.stringify({
      uid: "local-guest", level: 0, ms: 28_000, errors: 0, seed: 3, playedAt: Date.now(),
      submissionId: "5".repeat(32), custom: id, config, name: ""
    })
  });
  if (!res.ok) throw new Error(`status ${res.status} ${await res.text()}`);
});

await check("tracking score and profile keep the three modes separate", async () => {
  const res = await fetch(`${base}/api/records`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uid: "local-guest", level: 0, tracking: 1, ms: 11000, errors: 0 })
  });
  assert(res.ok, `status ${res.status}`);
  const { data } = await (await fetch(`${base}/api/me`)).json();
  assert(data.summary.completed === 1 && data.recentClassic.level === 5
    && data.summary.totalPlays === 5 && data.customRecords.length === 2
    && data.trackingRecords.length === 1 && data.trackingRecords[0].bestMs === 11000,
    JSON.stringify(data.summary));
});

server.close();
if (failures) {
  console.error(`${failures} smoke check(s) failed`);
  process.exit(1);
}
console.log("all smoke checks passed");
