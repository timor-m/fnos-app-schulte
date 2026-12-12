import {
  mergeBestTimes,
  mergeCustomBestTimes,
  mergeTrackingBestTimes,
  pendingScores,
  rememberRecentPlay,
  removePendingScore,
  scoreOwner,
  type PendingScore
} from "./storage";

import { customShapeLabel, type CustomLevelConfig } from "./levels";

// 以构建期确定的网关前缀为基准拼接 API 地址：
// 不能用 "./api/" 相对当前页面 URL 解析——fnOS 桌面入口的 iframe 地址不带尾斜杠时，
// 相对解析会丢一级路径变成 /app/api/*（404）。
const appBasePath = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;
const apiBase = new URL("api/", new URL(appBasePath, window.location.origin));

export function apiUrl(path: string): string {
  return new URL(path.replace(/^\//, ""), apiBase).toString();
}

type Envelope<T> = { ok: boolean; data: T };

async function get<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(apiUrl(path));
    if (!res.ok) return null;
    return ((await res.json()) as Envelope<T>).data;
  } catch {
    return null;
  }
}

export type Identity = { uid: string; username: string; guest: boolean };

export type PlayItem = {
  id: number;
  level: number;
  ms: number;
  errors: number;
  playedAt: number;
  /** 自定义关成绩：id 与兼容旧版的标题字段（系统关为 null）。 */
  customId?: string | null;
  customName?: string | null;
};

export type OverallEntry = {
  uid: string;
  username: string;
  completed: number;
  totalPlays: number;
  avgBestMs: number;
  totalBestMs: number;
  lastActive: number | null;
  rank: number;
  isMe: boolean;
};

export type LevelEntry = {
  uid: string;
  username: string;
  bestMs: number;
  plays: number;
  updatedAt: number;
  rank: number;
  isMe: boolean;
};

export type MeData = {
  user: Identity;
  summary: {
    completed: number;
    totalPlays: number;
    totalBestMs: number;
    avgBestMs: number;
    weekPlays: number;
    customCompleted: number;
    trackingCompleted: number;
  };
  records: Array<{ level: number; bestMs: number; plays: number; isFastest: boolean }>;
  bands: Array<{ name: string; from: number; to: number; done: number; total: number }>;
  trackingRecords: Array<{ level: number; bestMs: number }>;
  customRecords: Array<{ id: string; bestMs: number }>;
  recentClassic: { level: number; playedAt: number } | null;
  recentPlays: PlayItem[];
  /** 最近成绩下一页游标，null 表示没有更多 */
  playsCursor: number | null;
};

export async function fetchMe(): Promise<MeData | null> {
  const uid = scoreOwner();
  const data = await get<MeData>("me");
  if (!uid || uid !== scoreOwner() || data?.user.uid !== uid) return null;
  mergeBestTimes(data.records);
  mergeCustomBestTimes(data.customRecords ?? []);
  mergeTrackingBestTimes(data.trackingRecords ?? []);
  if (data.recentClassic) rememberRecentPlay(data.recentClassic);
  return data;
}

export type SessionInfo = {
  authenticated: boolean;
  uid: string | null;
  username: string | null;
  isAdmin: boolean;
  guest?: boolean;
  mustChangePassword?: boolean;
  authMode?: "local" | "fnos" | "development";
};

export function fetchSession(): Promise<SessionInfo | null> {
  return get<SessionInfo>("session");
}

export async function login(username: string, password: string): Promise<boolean> {
  const res = await fetch(apiUrl("auth/login"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
  return res.ok && Boolean((await res.json() as Envelope<unknown>).ok);
}

export async function logout(): Promise<void> { const res = await fetch(apiUrl("auth/logout"), { method: "POST" }); if (!res.ok || !(await res.json()).ok) throw new Error("退出失败"); }

export async function changePassword(password: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch(apiUrl("auth/password"), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
    const body = await res.json() as Envelope<unknown> & { error?: { message?: string } };
    return { ok: res.ok && Boolean(body.ok), message: body.error?.message };
  } catch {
    return { ok: false, message: "服务暂时不可用" };
  }
}
export type LocalAccount = { uid: string; username: string; mustChangePassword: boolean; disabledAt: number | null };
export async function fetchAccounts(): Promise<LocalAccount[] | null> { return get<LocalAccount[]>("auth/accounts"); }
export async function createAccount(username: string): Promise<boolean> { const r=await fetch(apiUrl("auth/accounts"),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username})}); return r.ok && Boolean((await r.json() as Envelope<unknown>).ok); }
export async function resetAccount(uid: string): Promise<boolean> { const r=await fetch(apiUrl("auth/accounts/reset"),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({uid})}); return r.ok && Boolean((await r.json() as Envelope<unknown>).ok); }
export async function deleteAccount(uid: string): Promise<{ ok: boolean; message?: string }> { try { const r=await fetch(apiUrl("auth/accounts/delete"),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({uid})}); const body=await r.json() as Envelope<unknown> & {error?:{message?:string}}; return {ok:r.ok&&Boolean(body.ok),message:body.error?.message}; } catch { return {ok:false,message:"服务暂时不可用"}; } }

export async function fetchMyPlays(cursor: number) {
  const uid = scoreOwner();
  const data = await get<{ uid: string; plays: PlayItem[]; nextCursor: number | null }>(`me-plays?cursor=${cursor}`);
  return uid && uid === scoreOwner() && uid === data?.uid ? data : null;
}

export type PlayerData = {
  user: {
    uid: string;
    username: string;
    isMe: boolean;
  };
  summary: {
    rank: number | null;
    completed: number;
    totalPlays: number;
    avgBestMs: number;
    weekPlays: number;
    fastestCount: number;
    lastActive: number | null;
  };
  records: Array<{ level: number; bestMs: number; plays: number; isFastest: boolean }>;
  bands: Array<{ name: string; from: number; to: number; done: number; total: number }>;
  recentPlays: PlayItem[];
  playsCursor: number | null;
};

export async function fetchPlayer(uid: string): Promise<PlayerData | "missing" | null> {
  try {
    const res = await fetch(apiUrl(`player?uid=${encodeURIComponent(uid)}`));
    if (res.status === 404) return "missing";
    if (!res.ok) return null;
    const body = await res.json() as Envelope<PlayerData>;
    return body.ok ? body.data : null;
  } catch {
    return null;
  }
}

export function fetchPlayerPlays(
  uid: string,
  cursor: number
): Promise<{ plays: PlayItem[]; nextCursor: number | null } | null> {
  return get<{ plays: PlayItem[]; nextCursor: number | null }>(
    `player-plays?uid=${encodeURIComponent(uid)}&cursor=${cursor}`
  );
}

export function fetchOverallBoard(): Promise<{ entries: OverallEntry[] } | null> {
  return get<{ entries: OverallEntry[] }>("leaderboard");
}

export async function fetchLevelBoard(level: number) {
  const uid = scoreOwner();
  const board = await get<{ entries: LevelEntry[]; viewerUid: string; personalBestMs: number | null }>(`leaderboard?level=${level}`);
  if (uid && uid === scoreOwner() && board?.viewerUid === uid && typeof board.personalBestMs === "number") {
    mergeBestTimes([{ level, bestMs: board.personalBestMs }]);
  }
  return board;
}

export type CustomBoard = { entries: LevelEntry[]; viewerUid: string; personalBestMs: number | null };

export async function fetchCustomBoard(customId: string): Promise<CustomBoard | null> {
  const uid = scoreOwner();
  const board = await get<CustomBoard>(`leaderboard?custom=${encodeURIComponent(customId)}`);
  if (uid && uid === scoreOwner() && board?.viewerUid === uid && typeof board.personalBestMs === "number") {
    mergeCustomBestTimes([{ id: customId, bestMs: board.personalBestMs }]);
  }
  return board;
}

export type FamilyCustomLevel = {
  id: string;
  name: string;
  config: CustomLevelConfig;
  players: number;
  fastestMs: number;
  lastPlayedAt: number;
};

export function sharedTitle(config: CustomLevelConfig) {
  const parts = [customShapeLabel(config.shape), `${config.targetCount} 个数字`];
  if (config.distractorCount) parts.push(`${config.distractorCount} 个干扰项`);
  if (config.timeLimitMs) parts.push(`${config.timeLimitMs / 1000}s`);
  if (config.dynamicSwapMs) parts.push(`每 ${config.dynamicSwapMs / 1000}s 重排`);
  return parts.join(" · ");
}

export async function fetchFamilyCustomLevels(): Promise<{ levels: FamilyCustomLevel[] } | null> {
  const data = await get<{ levels: FamilyCustomLevel[] }>("custom-levels");
  if (!data) return null;
  return { levels: data.levels.map(row => ({ ...row, name: sharedTitle(row.config) })) };
}

export type RemoteCustomLevel = { id: string; name: string; config: CustomLevelConfig };

export async function fetchCustomLevelConfig(id: string): Promise<RemoteCustomLevel | null> {
  const response = await fetch(apiUrl(`custom-level?id=${encodeURIComponent(id)}`));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("关卡加载失败");
  const { data } = await response.json() as Envelope<RemoteCustomLevel>;
  return { ...data, name: sharedTitle(data.config) };
}

export async function publishCustomLevel(id: string, config: CustomLevelConfig) {
  const response = await fetch(apiUrl("custom-level"), {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, config })
  });
  return response.ok && (await response.json()).data?.id === id;
}

export type TrackingBoard = { entries: LevelEntry[]; viewerUid: string; personalBestMs: number | null };
export type TrackingOverviewItem = { level: number; players: number; fastestMs: number; lastPlayedAt: number };

export function fetchTrackingBoard(level: number): Promise<TrackingBoard | null> {
  return get<TrackingBoard>(`leaderboard?tracking=${level}`);
}

export function fetchTrackingOverview(): Promise<{ levels: TrackingOverviewItem[] } | null> {
  return get<{ levels: TrackingOverviewItem[] }>("leaderboard?tracking=");
}

export type SubmitResult = {
  best: number;
  isNewBest: boolean;
  plays: number;
  levelBest: number;
  isLevelBest: boolean;
};

export type ScoreSyncStatus = "sending" | "synced" | "pending" | "unsaved" | "rejected";
export type SyncError = { error: string; terminal: boolean };
type SyncResult = SubmitResult | SyncError | null;

const submissions = new Map<string, Promise<SyncResult>>();

export function syncScore(score: PendingScore): Promise<SyncResult> {
  if (score.uid !== scoreOwner()) return Promise.resolve(null);
  const existing = submissions.get(score.submissionId);
  if (existing) return existing;
  const request = sendScore(score).finally(() => submissions.delete(score.submissionId));
  submissions.set(score.submissionId, request);
  return request;
}

async function responseError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json() as { error?: { message?: string } };
    return body.error?.message || fallback;
  } catch {
    return fallback;
  }
}

async function sendScore(score: PendingScore): Promise<SyncResult> {
  try {
    const res = await fetch(apiUrl("records"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...score, name: undefined })
    });
    if (res.status === 422 || res.status === 409) {
      const message = await responseError(res, `提交被拒绝（${res.status}）`);
      // 409 是账号不一致：保留待同步成绩，切回原账号仍可补传。
      if (res.status === 422) removePendingScore(score);
      return { error: message, terminal: true };
    }
    if (!res.ok) return { error: `服务器返回 ${res.status}，请稍后重试`, terminal: false };
    const json = (await res.json()) as Envelope<SubmitResult>;
    if (!json.ok) return { error: "服务器未能保存成绩，请重试", terminal: false };
    if (score.uid === scoreOwner()) {
      if (score.custom) mergeCustomBestTimes([{ id: score.custom, bestMs: json.data.best }]);
      else if (score.tracking) mergeTrackingBestTimes([{ level: score.tracking, bestMs: json.data.best }]);
      else mergeBestTimes([{ level: score.level, bestMs: json.data.best }]);
    }
    if (!score.custom && !score.tracking) rememberRecentPlay(score, score.uid);
    removePendingScore(score);
    return json.data;
  } catch {
    return null;
  }
}

export async function syncPendingScores(): Promise<void> {
  for (const score of pendingScores()) {
    if (score.uid !== scoreOwner() || !await syncScore(score)) break;
  }
}
