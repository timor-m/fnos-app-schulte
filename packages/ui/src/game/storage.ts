import { SOUND_THEMES, type SoundTheme } from "./tones";
import { isValidTrackingLevel } from "../../../shared/tracking";
import { isValidLevel, firstPlayableLevel, LAYOUT_UNLOCKS, type CustomLevelConfig, type LayoutUnlock, type Ruleset } from "./levels";

const SETTINGS_KEY = "schulte:settings:v2";
const RECENT_PLAY_KEY = "recent-play:classic";
const TRACKING_RECORDS_KEY = "tracking-records:v1";
const CUSTOM_LIBRARY_KEY = "custom-levels:v1";
const CUSTOM_RECORDS_KEY = "custom-records:v1";
let owner: string | null = null;
const temporaryValues = new Map<string, string>();

export function setScoreOwner(uid: string | null): void {
  owner = uid;
}

export function scoreOwner(): string | null {
  return owner;
}

function accountPrefix(uid: string): string {
  return `schulte:user:${encodeURIComponent(uid)}:`;
}

function accountKey(key: string): string | null {
  return owner ? accountPrefix(owner) + key : null;
}

export type GameSettings = {
  sound: boolean;
  haptics: boolean;
  soundTheme: SoundTheme;
  volume: number;
  comboSound: boolean;
  countdownSound: boolean;
};
export const DEFAULT_SETTINGS: GameSettings = {
  sound: true, haptics: true, soundTheme: "clear", volume: 75, comboSound: true, countdownSound: true
};

function readJson<T>(key: string | null, fallback: T): T {
  if (key) {
    try {
      const value = temporaryValues.get(key) ?? localStorage.getItem(key);
      if (value !== null) return JSON.parse(value) ?? fallback;
    } catch { /* 本地存储可能被系统禁用。 */ }
  }
  return fallback;
}

function writeJson(key: string | null, value: unknown): boolean {
  if (!key) return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    temporaryValues.delete(key);
    return true;
  } catch {
    temporaryValues.set(key, JSON.stringify(value));
    return false;
  }
}

export function loadRecords(ruleset: Ruleset = "v3"): Record<string, number> {
  const records = readJson(accountKey(`records:${ruleset}`), {} as Record<string, number>);
  for (const key of Object.keys(records)) {
    if (!isValidLevel(Number(key))) delete records[key];
  }
  if (ruleset === "v3") {
    for (const play of pendingScores().filter(isClassic)) {
      records[play.level] = Math.min(records[play.level] ?? Infinity, play.ms);
    }
  }
  return records;
}

export function mergeBestTimes(records: Array<{ level: number; bestMs: number }>, ruleset: Ruleset = "v3") {
  const key = accountKey(`records:${ruleset}`);
  const bests = readJson(key, {} as Record<string, number>);
  let changed = false;
  for (const { level, bestMs } of records) {
    if (isValidLevel(level) && bestMs < (bests[level] ?? Infinity)) {
      bests[level] = bestMs;
      changed = true;
    }
  }
  if (changed) writeJson(key, bests);
}

export function completedLevels(records = loadRecords()): Set<number> {
  return new Set(Object.keys(records).map(Number).filter(isValidLevel));
}

function isClassic(play: PendingScore) {
  return !play.tracking && !play.custom && isValidLevel(play.level);
}

type RecentPlay = { level: number; playedAt: number };

export function rememberRecentPlay(play: RecentPlay, uid = owner): void {
  if (!uid) return;
  const key = accountPrefix(uid) + RECENT_PLAY_KEY;
  const previous = readJson<RecentPlay | null>(key, null);
  if (previous && previous.playedAt > play.playedAt) return;
  if (previous?.playedAt === play.playedAt && previous.level === play.level) return;
  writeJson(key, { level: play.level, playedAt: play.playedAt });
}

export function nextTrainingLevel(doneLevels: ReadonlySet<number>): number {
  const saved = readJson<RecentPlay | null>(accountKey(RECENT_PLAY_KEY), null);
  const pendingAll = pendingScores().filter(isClassic);
  const pending = pendingAll.length > 0 ? pendingAll[pendingAll.length - 1] : undefined;
  const recent = pending && (!saved || pending.playedAt >= saved.playedAt) ? pending : saved;
  return firstPlayableLevel(doneLevels, recent?.level);
}

export function bestTime(level: number, ruleset: Ruleset = "v3"): number | null {
  return loadRecords(ruleset)[level] ?? null;
}

export function saveRecord(level: number, ms: number, ruleset: Ruleset = "v3"): boolean {
  const previous = bestTime(level, ruleset);
  if (previous !== null && previous <= ms) return false;
  mergeBestTimes([{ level, bestMs: ms }], ruleset);
  return true;
}

export function seenLayoutUnlocks(): Set<number> {
  const values = readJson<unknown>(accountKey("layout-unlocks:v3"), []);
  return new Set(Array.isArray(values) ? values.filter(Number.isInteger) : []);
}

export function markLayoutUnlockSeen(level: number, doneLevels = completedLevels()): void {
  const seen = seenLayoutUnlocks();
  for (const unlock of LAYOUT_UNLOCKS) {
    if (unlock.afterLevel !== null && doneLevels.has(unlock.afterLevel) && unlock.level <= level) seen.add(unlock.level);
  }
  writeJson(accountKey("layout-unlocks:v3"), [...seen]);
}

export function highestUnseenLayoutUnlock(doneLevels: ReadonlySet<number>): LayoutUnlock | null {
  const seen = seenLayoutUnlocks();
  return [...LAYOUT_UNLOCKS].reverse().find((unlock) => unlock.afterLevel !== null && doneLevels.has(unlock.afterLevel) && !seen.has(unlock.level)) ?? null;
}

export type PendingScore = {
  uid: string;
  submissionId: string;
  level: number;
  ms: number;
  errors: number;
  seed: number | null;
  playedAt: number;
  /** 自定义关卡：仅提交 id 和配置，服务端重算校验。 */
  custom?: string;
  config?: CustomLevelConfig;
  /** 追踪关卡：关卡号（1-500）。 */
  tracking?: number;
};

export function enqueueScore(play: Pick<PendingScore, "level" | "ms" | "errors" | "seed"> & Partial<PendingScore>) {
  if (!owner) throw new Error("需要确认账号后才能保存成绩");
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const submissionId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const score: PendingScore = { ...play, uid: owner, submissionId, playedAt: Date.now() };
  const persisted = writeJson(accountKey(`pending:${submissionId}`), score);
  return { score, persisted };
}

export function pendingScores(): PendingScore[] {
  if (!owner) return [];
  const scores: PendingScore[] = [];
  const prefix = accountKey("pending:")!;
  const keys = new Set(temporaryValues.keys());
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) keys.add(key);
    }
  } catch { /* 无持久存储时，仍可在当前页面重试。 */ }
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const score = readJson<PendingScore | null>(key, null);
    if (score?.uid === owner && key === prefix + score.submissionId) scores.push(score);
  }
  return scores.sort((a, b) => a.playedAt - b.playedAt);
}

export function removePendingScore(score: PendingScore): void {
  const key = accountPrefix(score.uid) + "pending:" + score.submissionId;
  temporaryValues.delete(key);
  try {
    localStorage.removeItem(key);
  } catch { /* 关闭存储后可通过幂等请求安全重试。 */ }
}

export function loadSettings(): GameSettings {
  const saved = readJson<Partial<GameSettings>>(SETTINGS_KEY, {});
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of ["sound", "haptics", "comboSound", "countdownSound"] as const) {
    if (typeof saved[key] === "boolean") settings[key] = saved[key];
  }
  if (typeof saved.soundTheme === "string" && Object.prototype.hasOwnProperty.call(SOUND_THEMES, saved.soundTheme)) {
    settings.soundTheme = saved.soundTheme;
  }
  if (typeof saved.volume === "number" && Number.isFinite(saved.volume)) {
    settings.volume = Math.max(0, Math.min(100, Math.round(saved.volume)));
  }
  return settings;
}

export function saveSettings(settings: GameSettings): void {
  writeJson(SETTINGS_KEY, settings);
}

export function hasSeenTimedWarmup(): boolean {
  return readJson(accountKey("timed-warmup:v3"), false);
}

export function markTimedWarmupSeen(): void {
  writeJson(accountKey("timed-warmup:v3"), true);
}

// ---- 自定义关卡库（本地，无上限；成绩同步走 custom_plays/custom_bests）----

export type CustomLevelEntry = { name: string; config: CustomLevelConfig; addedAt: number };

/** 本地关卡库：键为内容寻址 ID。 */
export function loadCustomLibrary(): Record<string, CustomLevelEntry> {
  const library = readJson<unknown>(accountKey(CUSTOM_LIBRARY_KEY), {});
  if (typeof library !== "object" || library === null || Array.isArray(library)) return {};
  return library as Record<string, CustomLevelEntry>;
}

export function saveCustomLevel(id: string, entry: CustomLevelEntry): boolean {
  const library = loadCustomLibrary();
  library[id] = entry;
  return writeJson(accountKey(CUSTOM_LIBRARY_KEY), library);
}

export function removeCustomLevel(id: string): void {
  const library = loadCustomLibrary();
  if (!Object.prototype.hasOwnProperty.call(library, id)) return;
  delete library[id];
  writeJson(accountKey(CUSTOM_LIBRARY_KEY), library);
}

export function loadCustomRecords(): Record<string, number> {
  const records = readJson(accountKey(CUSTOM_RECORDS_KEY), {} as Record<string, number>);
  for (const play of pendingScores()) {
    if (play.custom) records[play.custom] = Math.min(records[play.custom] ?? Infinity, play.ms);
  }
  return records;
}

export function mergeCustomBestTimes(records: Array<{ id: string; bestMs: number }>) {
  const key = accountKey(CUSTOM_RECORDS_KEY);
  const bests = readJson(key, {} as Record<string, number>);
  let changed = false;
  for (const { id, bestMs } of records) {
    if (bestMs < (bests[id] ?? Infinity)) {
      bests[id] = bestMs;
      changed = true;
    }
  }
  if (changed) writeJson(key, bests);
}

export function customBestTime(id: string): number | null {
  return loadCustomRecords()[id] ?? null;
}

export function saveCustomRecord(id: string, ms: number): boolean {
  const previous = customBestTime(id);
  if (previous !== null && previous <= ms) return false;
  mergeCustomBestTimes([{ id, bestMs: ms }]);
  return true;
}

export function loadTrackingRecords(): Record<number, number> {
  const records = readJson<Record<number, number>>(accountKey(TRACKING_RECORDS_KEY), {});
  for (const { tracking, ms } of pendingScores()) {
    if (tracking && isValidTrackingLevel(tracking)) records[tracking] = Math.min(records[tracking] ?? Infinity, ms);
  }
  return records;
}

export function mergeTrackingBestTimes(records: Array<{ level: number; bestMs: number }>) {
  const key = accountKey(TRACKING_RECORDS_KEY);
  const bests = readJson<Record<number, number>>(key, {});
  let changed = false;
  for (const { level, bestMs } of records) {
    if (isValidTrackingLevel(level) && bestMs < (bests[level] ?? Infinity)) {
      bests[level] = bestMs;
      changed = true;
    }
  }
  if (changed) writeJson(key, bests);
}

export function clearAllData(): void {
  if (!owner) return;
  // 待同步成绩是唯一的训练流水，清理缓存后仍需补传。
  for (const suffix of ["records:v2", "records:v3", RECENT_PLAY_KEY, "layout-unlocks:v3", "timed-warmup:v3", TRACKING_RECORDS_KEY, CUSTOM_RECORDS_KEY, "recent-play:v3"]) {
    const key = accountKey(suffix)!;
    temporaryValues.delete(key);
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }
}
