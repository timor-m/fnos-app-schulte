export const MAX_LEVEL = 600;
export const DYNAMIC_FROM_LEVEL = 501;
export const TIMED_FROM_LEVEL = 101;
export const SEQUENTIAL_FROM_LEVEL = TIMED_FROM_LEVEL;
export const CURRENT_RULESET = "v3" as const;

export type Ruleset = "v2" | "v3";
export type BoardShape =
  | "grid"
  | "hex"
  | "radial"
  | "spiral"
  | "scatter"
  | "triangle"
  | "wave"
  | "fan"
  | "orbit"
  | "diamond"
  | "petal"
  | "track"
  | "snake";

export type LevelBand = { name: string; from: number; to: number };

export type VisualProfile = {
  colorCount: number;
  fontMin: number;
  fontMax: number;
  maxRotation: number;
};

export type LevelProfile = {
  ruleset: Ruleset;
  level: number;
  shape: BoardShape;
  targetCount: number;
  distractorCount: number;
  totalCount: number;
  visual: VisualProfile;
  timeLimitMs: number | null;
};

export type LayoutUnlock = {
  level: number;
  afterLevel: number | null;
  shape: BoardShape;
  name: string;
};

export const LEVEL_BANDS: LevelBand[] = [
  { name: "入门", from: 1, to: 10 },
  { name: "基础", from: 11, to: 25 },
  { name: "进阶", from: 26, to: 45 },
  { name: "高手", from: 46, to: 70 },
  { name: "大师", from: 71, to: 100 },
  { name: "骨灰", from: 101, to: 200 },
  { name: "地狱", from: 201, to: 350 },
  { name: "传说", from: 351, to: 500 },
  { name: "神话", from: 501, to: 600 }
];

/** 经典动态关：501 起定时全量重排（含飞行动效），间隔随关卡收紧；静态关返回 null。 */
export function dynamicSwapMsForLevel(level: number): number | null {
  if (level < DYNAMIC_FROM_LEVEL) return null;
  if (level <= 525) return 10_000;
  if (level <= 550) return 8_000;
  if (level <= 575) return 6_000;
  return 5_000;
}

export const LAYOUT_UNLOCKS: LayoutUnlock[] = [
  { level: 1, afterLevel: null, shape: "grid", name: "方格" },
  { level: 6, afterLevel: null, shape: "hex", name: "蜂巢" },
  { level: 11, afterLevel: null, shape: "radial", name: "圆盘" },
  { level: 16, afterLevel: null, shape: "spiral", name: "螺旋" },
  { level: 21, afterLevel: null, shape: "scatter", name: "星群" },
  { level: 101, afterLevel: 100, shape: "triangle", name: "三角阵" },
  { level: 151, afterLevel: 150, shape: "wave", name: "波浪" },
  { level: 201, afterLevel: 200, shape: "fan", name: "扇形" },
  { level: 251, afterLevel: 250, shape: "orbit", name: "椭圆轨道" },
  { level: 301, afterLevel: 300, shape: "diamond", name: "菱形阵" },
  { level: 351, afterLevel: 350, shape: "petal", name: "花瓣" },
  { level: 401, afterLevel: 400, shape: "track", name: "跑道" },
  { level: 451, afterLevel: 450, shape: "snake", name: "蛇形路径" }
];

const SHAPE_NAMES: Record<BoardShape, string> = Object.fromEntries(
  LAYOUT_UNLOCKS.map((item) => [item.shape, item.name])
) as Record<BoardShape, string>;

const SHAPE_TIME_FACTORS: Record<BoardShape, number> = {
  grid: 1,
  triangle: 1.04,
  diamond: 1.04,
  hex: 1.06,
  wave: 1.06,
  snake: 1.06,
  radial: 1.08,
  fan: 1.08,
  track: 1.08,
  spiral: 1.1,
  scatter: 1.1,
  orbit: 1.1,
  petal: 1.1
};

const ADVANCED_TIME_START_LEVEL = 200;
const ADVANCED_START_PER_TARGET_MS = 1900;
const ADVANCED_END_PER_TARGET_MS = 1400;
const DISTRACTOR_TIME_BONUS_MS = 150;
/** 限时曲线按 500 关归一化：扩关不改变既有关卡限时，501+ 沿用同一斜率继续收紧。 */
const ADVANCED_TIME_SPAN_LEVELS = 300;

const shapeCache: BoardShape[] = [];

function hashString(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function isRuleset(value: unknown): value is Ruleset {
  return value === "v2" || value === "v3";
}

export function isValidScoreTime(ms: number): boolean {
  return Number.isFinite(ms) && ms >= 500 && ms <= 3_600_000;
}

export function isValidLevel(level: number): boolean {
  return Number.isInteger(level) && level >= 1 && level <= MAX_LEVEL;
}

export function shapeName(shape: BoardShape): string {
  return SHAPE_NAMES[shape];
}

export function layoutUnlockAt(level: number): LayoutUnlock | null {
  return LAYOUT_UNLOCKS.find((item) => item.level === level) ?? null;
}

export function layoutUnlockAfter(level: number): LayoutUnlock | null {
  return LAYOUT_UNLOCKS.find((item) => item.afterLevel === level) ?? null;
}

export function unlockedShapesForLevel(level: number): BoardShape[] {
  return LAYOUT_UNLOCKS.filter((item) => item.level <= level).map((item) => item.shape);
}

function v3ShapeForLevel(level: number): BoardShape {
  while (shapeCache.length < level) {
    const current = shapeCache.length + 1;
    const forced = layoutUnlockAt(current);
    if (forced) {
      shapeCache.push(forced.shape);
      continue;
    }

    const unlocked = unlockedShapesForLevel(current);
    const previous = shapeCache[current - 2];
    let choices = unlocked.filter((shape) => shape !== previous);
    if (choices.length === 0) choices = unlocked;

    const latestUnlock = [...LAYOUT_UNLOCKS].reverse().find((item) => item.level < current && item.level >= current - 10);
    const weighted = choices.flatMap((shape) => {
      const weight = latestUnlock?.shape === shape ? 3 : 1;
      return Array.from({ length: weight }, () => shape);
    });
    shapeCache.push(weighted[hashString(`schulte:shape:v3:${current}`) % weighted.length]);
  }
  return shapeCache[level - 1];
}

export function legacyGridSizeForLevel(level: number): number {
  if (level <= 3) return 3;
  if (level <= 6) return 4;
  if (level <= 25) return 5;
  if (level <= 45) return 6;
  if (level <= 70) return 7;
  if (level <= 110) return 8;
  if (level <= 200) return 9;
  return 10;
}

export function targetCountForLevel(level: number, ruleset: Ruleset = CURRENT_RULESET): number {
  if (ruleset === "v2") return legacyGridSizeForLevel(level) ** 2;
  if (level <= 5) return 9;
  if (level <= 15) return 12;
  if (level <= 45) return 16;
  if (level <= 70) return 20;
  if (level <= 150) return 25;
  if (level <= 199) return 30;
  if (level <= 250) return 32;
  if (level <= 300) return 34;
  if (level <= 400) return 36;
  if (level <= 450) return 34;
  return 32;
}

export function distractorCountForLevel(level: number, ruleset: Ruleset = CURRENT_RULESET): number {
  if (ruleset === "v2" || level < 200) return 0;
  if (level <= 225) return 3;
  if (level <= 250) return 5;
  if (level <= 275) return 7;
  if (level <= 300) return 9;
  if (level <= 350) return 11;
  if (level <= 400) return 13;
  if (level <= 450) return 15;
  return 17;
}

export function visualProfileForLevel(level: number, ruleset: Ruleset = CURRENT_RULESET): VisualProfile {
  if (ruleset === "v2") return { colorCount: 5, fontMin: 0.82, fontMax: 1.24, maxRotation: 0 };
  if (level <= 25) return { colorCount: 2, fontMin: 0.96, fontMax: 1.04, maxRotation: 0 };
  if (level <= 70) return { colorCount: 4, fontMin: 0.9, fontMax: 1.1, maxRotation: 0 };
  if (level <= 150) return { colorCount: 5, fontMin: 0.84, fontMax: 1.16, maxRotation: 0 };
  if (level <= 300) return { colorCount: 5, fontMin: 0.78, fontMax: 1.22, maxRotation: 4 };
  if (level <= 400) return { colorCount: 5, fontMin: 0.78, fontMax: 1.22, maxRotation: 6 };
  return { colorCount: 5, fontMin: 0.76, fontMax: 1.24, maxRotation: 8 };
}

export function shapeForLevel(level: number, ruleset: Ruleset = CURRENT_RULESET): BoardShape {
  if (ruleset === "v2") return level % 3 === 0 ? "hex" : "grid";
  return v3ShapeForLevel(level);
}

export function levelProfileForLevel(level: number, ruleset: Ruleset = CURRENT_RULESET): LevelProfile {
  const shape = shapeForLevel(level, ruleset);
  const targetCount = targetCountForLevel(level, ruleset);
  const distractorCount = distractorCountForLevel(level, ruleset);
  return {
    ruleset,
    level,
    shape,
    targetCount,
    distractorCount,
    totalCount: targetCount + distractorCount,
    visual: visualProfileForLevel(level, ruleset),
    timeLimitMs: timeLimitForLevel(level, ruleset, shape, targetCount)
  };
}

export function gridSizeForLevel(level: number, ruleset: Ruleset = CURRENT_RULESET): number {
  return ruleset === "v2" ? legacyGridSizeForLevel(level) : Math.ceil(Math.sqrt(targetCountForLevel(level)));
}

export function cellCountForLevel(level: number, ruleset: Ruleset = CURRENT_RULESET): number {
  const profile = levelProfileForLevel(level, ruleset);
  return profile.totalCount;
}

export function levelBand(level: number): string {
  return (LEVEL_BANDS.find((item) => level >= item.from && level <= item.to) ?? LEVEL_BANDS[LEVEL_BANDS.length - 1]).name;
}

export function isLevelUnlocked(level: number, doneLevels: ReadonlySet<number>): boolean {
  if (level < SEQUENTIAL_FROM_LEVEL) return true;
  return doneLevels.has(level) || doneLevels.has(level - 1);
}

export function firstPlayableLevel(doneLevels: ReadonlySet<number>, afterLevel = 0): number {
  // A legacy best-times cache has no chronology, unless it contains exactly one level.
  const candidate = doneLevels.size === 1 ? (doneLevels.values().next().value ?? 0) : afterLevel;
  const last = doneLevels.has(candidate) && isValidLevel(candidate) ? candidate : 0;
  for (let offset = 0; offset < MAX_LEVEL; offset += 1) {
    const level = (last + offset) % MAX_LEVEL + 1;
    if (!doneLevels.has(level) && isLevelUnlocked(level, doneLevels)) return level;
  }
  return MAX_LEVEL;
}

// ---- 自定义关卡 ----

export type CustomShapePoint = { x: number; y: number };
export type CustomLevelShape = BoardShape | "drawn";

/** 自定义关卡配置（不含名称；内容寻址 ID 只由这些字段决定）。 */
export type CustomLevelConfig = {
  shape: CustomLevelShape;
  /** shape 为 "drawn" 时必填：手绘单笔画路径（1000×1000 坐标系，顺序即笔画顺序）。 */
  path: CustomShapePoint[] | null;
  targetCount: number;
  distractorCount: number;
  timeLimitMs: number | null;
  /** 动态玩法：每 N 毫秒交换两个未完成格子的数字；null 为静态。 */
  dynamicSwapMs?: number | null;
};

export const CUSTOM_MIN_TARGETS = 4;
export const CUSTOM_MAX_TARGETS = 49;
export const CUSTOM_MAX_DISTRACTORS = 12;
export const CUSTOM_MIN_TIME_LIMIT_MS = 10_000;
export const CUSTOM_MAX_TIME_LIMIT_MS = 600_000;
/** 手绘路径上每个数字沿路径所需的最小弧长。 */
export const CUSTOM_PATH_UNIT = 80;

/** distributeWeighted 各形状的最小容纳点数（见 packages/ui/src/game/levels.ts）。 */
export const CUSTOM_MIN_TARGETS_BY_SHAPE: Record<BoardShape, number> = {
  grid: 4,
  hex: 4,
  radial: 7,
  spiral: 4,
  scatter: 4,
  triangle: 4,
  wave: 4,
  fan: 8,
  orbit: 7,
  diamond: 4,
  petal: 7,
  track: 8,
  snake: 4
};

export function customPathLength(path: CustomShapePoint[]): number {
  let length = 0;
  for (let index = 1; index < path.length; index += 1) {
    length += Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y);
  }
  return length;
}

/** 首尾距离不超过该阈值时视为闭合笔画，数字沿路径环绕排布。 */
export const CUSTOM_PATH_CLOSE_THRESHOLD = 60;

export function customPathClosed(path: CustomShapePoint[]): boolean {
  if (path.length < 3) return false;
  const first = path[0];
  const last = path[path.length - 1];
  return Math.hypot(first.x - last.x, first.y - last.y) <= CUSTOM_PATH_CLOSE_THRESHOLD;
}

/** 手绘路径能容纳的最大目标数。 */
export function customMaxTargetsForPath(path: CustomShapePoint[]): number {
  return Math.min(CUSTOM_MAX_TARGETS, Math.floor(customPathLength(path) / CUSTOM_PATH_UNIT));
}

function canonicalCustomConfig(config: CustomLevelConfig): string {
  return JSON.stringify({
    shape: config.shape,
    path: config.path ? config.path.map((point) => [Math.round(point.x), Math.round(point.y)]) : null,
    targetCount: config.targetCount,
    distractorCount: config.distractorCount,
    timeLimitMs: config.timeLimitMs,
    // 仅动态配置包含该键：保证旧静态配置的 canonical 与 ID 完全不变。
    ...(config.dynamicSwapMs ? { dynamicSwapMs: config.dynamicSwapMs } : {})
  });
}

export const CUSTOM_MIN_SWAP_MS = 2000;
export const CUSTOM_MAX_SWAP_MS = 30_000;

/** 只持久化参与关卡定义的字段，避免把本机名称等附加信息写入家庭共享库。 */
export function sharedConfigJson(config: CustomLevelConfig): string {
  const { shape, path, targetCount, distractorCount, timeLimitMs, dynamicSwapMs } = config;
  return JSON.stringify({
    shape, targetCount, distractorCount, timeLimitMs, dynamicSwapMs,
    path: path?.map(({ x, y }) => ({ x, y })) ?? null
  });
}

/** 内容寻址 ID：配置相同则 ID 相同（与显示名称无关），家人同配置同榜。 */
export function customId(config: CustomLevelConfig): string {
  return `c${hashString(canonicalCustomConfig(config)).toString(16).padStart(8, "0")}`;
}

/** 校验自定义关卡配置，返回错误文案；合法时返回 null。客户端编辑器与服务端共用。 */
export function validateCustomConfig(config: CustomLevelConfig): string | null {
  if (config.shape === "drawn") {
    const path = config.path ?? [];
    if (!Array.isArray(path) || path.length < 2 || path.length > 1200) return "请先绘制一条完整的路径";
    if (!path.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.x <= 1000 && point.y >= 0 && point.y <= 1000)) {
      return "手绘路径坐标超出范围";
    }
    if (customMaxTargetsForPath(path) < CUSTOM_MIN_TARGETS) {
      return "手绘路径太短，无法排下至少 4 个数字，请画长一些";
    }
  } else if (config.path != null || !Object.prototype.hasOwnProperty.call(CUSTOM_MIN_TARGETS_BY_SHAPE, config.shape)) {
    return "未知的图形类型";
  }

  const minTargets = config.shape === "drawn"
    ? CUSTOM_MIN_TARGETS
    : CUSTOM_MIN_TARGETS_BY_SHAPE[config.shape as BoardShape];
  if (!Number.isInteger(config.targetCount) || config.targetCount < minTargets || config.targetCount > CUSTOM_MAX_TARGETS) {
    return `${config.shape === "drawn" ? "手绘" : "该图形"}至少需要 ${minTargets} 个数字，最多 ${CUSTOM_MAX_TARGETS} 个`;
  }
  if (config.shape === "drawn" && config.path && config.targetCount > customMaxTargetsForPath(config.path)) {
    return "数字数量超过手绘路径可容纳的上限，请减少数字或画长一些";
  }
  if (!Number.isInteger(config.distractorCount) || config.distractorCount < 0 || config.distractorCount > CUSTOM_MAX_DISTRACTORS) {
    return `干扰项数量需在 0 到 ${CUSTOM_MAX_DISTRACTORS} 之间`;
  }
  if (config.timeLimitMs !== null) {
    if (!Number.isInteger(config.timeLimitMs) ||
        config.timeLimitMs < CUSTOM_MIN_TIME_LIMIT_MS || config.timeLimitMs > CUSTOM_MAX_TIME_LIMIT_MS) {
      return `限时需在 ${CUSTOM_MIN_TIME_LIMIT_MS / 1000} 秒到 ${CUSTOM_MAX_TIME_LIMIT_MS / 60000} 分钟之间`;
    }
  }
  if (config.dynamicSwapMs != null) {
    if (!Number.isInteger(config.dynamicSwapMs) ||
        config.dynamicSwapMs < CUSTOM_MIN_SWAP_MS || config.dynamicSwapMs > CUSTOM_MAX_SWAP_MS) {
      return `动态交换间隔需在 ${CUSTOM_MIN_SWAP_MS / 1000} 秒到 ${CUSTOM_MAX_SWAP_MS / 1000} 秒之间`;
    }
  }
  return null;
}

export function timeLimitForLevel(
  level: number,
  ruleset: Ruleset = CURRENT_RULESET,
  shape = shapeForLevel(level, ruleset),
  targetCount = targetCountForLevel(level, ruleset)
): number | null {
  if (level < TIMED_FROM_LEVEL) return null;
  if (ruleset === "v2") {
    const perCellMs = Math.max(850, 1750 - (level - TIMED_FROM_LEVEL) * 2.2);
    return Math.round(targetCount * perCellMs);
  }
  const perTargetMs = level <= 120
    ? 2400
    : level <= 150
      ? 2200
      : level < 200
        ? 2000
        : ADVANCED_START_PER_TARGET_MS
          - ((level - ADVANCED_TIME_START_LEVEL) / ADVANCED_TIME_SPAN_LEVELS)
            * (ADVANCED_START_PER_TARGET_MS - ADVANCED_END_PER_TARGET_MS);
  const distractorBonus = level >= ADVANCED_TIME_START_LEVEL
    ? distractorCountForLevel(level, ruleset) * DISTRACTOR_TIME_BONUS_MS
    : 0;
  return Math.round(targetCount * perTargetMs * SHAPE_TIME_FACTORS[shape] + distractorBonus);
}
