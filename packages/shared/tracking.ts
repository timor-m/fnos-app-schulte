import { LAYOUT_UNLOCKS, type BoardShape } from "./levels";

export const MAX_TRACKING_LEVEL = 500;

export type TrackingBand = { name: string; from: number; to: number };

export const TRACKING_BANDS: TrackingBand[] = [
  { name: "体验", from: 1, to: 50 },
  { name: "基础", from: 51, to: 100 },
  { name: "进阶", from: 101, to: 150 },
  { name: "高手", from: 151, to: 200 },
  { name: "大师", from: 201, to: 250 },
  { name: "骨灰", from: 251, to: 300 },
  { name: "地狱", from: 301, to: 350 },
  { name: "传说", from: 351, to: 400 },
  { name: "神话", from: 401, to: 450 },
  { name: "无尽", from: 451, to: 500 }
];

export type TrackingProfile = {
  level: number;
  targetCount: number;
  distractorCount: number;
  observeMs: number;
  seekMs: number;
  speed: number;
  /** 背景噪音强度 0-1（201 关起连续增强）。 */
  noise: number;
  totalLimitMs: number | null;
  shape: BoardShape;
};

export function isValidTrackingLevel(level: number): boolean {
  return Number.isInteger(level) && level >= 1 && level <= MAX_TRACKING_LEVEL;
}

export function isTrackingUnlocked(level: number, doneLevels: ReadonlySet<number>): boolean {
  if (level <= 5) return true;
  return doneLevels.has(level) || doneLevels.has(level - 1);
}

function trackingShape(level: number): BoardShape {
  // 前 350 关按经典顺序逐个解锁布局，之后 13 种循环混合。
  const unlockIndex = Math.floor((level - 1) / 27);
  if (unlockIndex < LAYOUT_UNLOCKS.length) return LAYOUT_UNLOCKS[unlockIndex].shape;
  return LAYOUT_UNLOCKS[(level - 1) % LAYOUT_UNLOCKS.length].shape;
}

/** 500 关连续难度曲线：所有因子随 t 同步微调，无档位跳变。 */
export function trackingProfile(level: number): TrackingProfile {
  const t = (level - 1) / (MAX_TRACKING_LEVEL - 1);
  const targetCount = Math.min(42, 6 + Math.floor((level - 1) / 14) + Math.floor((level - 1) / 60));
  return {
    level,
    targetCount,
    distractorCount: t < 0.3 ? 0 : Math.round((10 * (t - 0.3)) / 0.7),
    observeMs: Math.round(5000 - 3000 * t),
    seekMs: Math.round(10000 - 7000 * t),
    speed: Math.round(40 + 160 * t ** 1.15),
    noise: t < 0.4 ? 0 : (t - 0.4) / 0.6,
    totalLimitMs: trackingTotalLimit(level, targetCount),
    shape: trackingShape(level)
  };
}

export function trackingTotalLimit(level: number, targetCount: number): number | null {
  const t = (level - 1) / (MAX_TRACKING_LEVEL - 1);
  if (t < 0.8) return null;
  return Math.round(targetCount * (2500 - (700 * (t - 0.8)) / 0.2));
}

/** 星级基准：观察与寻找的经验基准用时，随数字量与关卡收紧。 */
export function trackingParMs(level: number, targetCount: number): number {
  const t = (level - 1) / (MAX_TRACKING_LEVEL - 1);
  return Math.round(targetCount * (2200 - 600 * t) + 6000 - 2000 * t);
}

export function trackingStars(ms: number, level: number, targetCount: number): number {
  const par = trackingParMs(level, targetCount);
  if (ms <= par * 0.8) return 3;
  if (ms <= par * 1.2) return 2;
  return 1;
}
