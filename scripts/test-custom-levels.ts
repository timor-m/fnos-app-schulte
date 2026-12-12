import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  CUSTOM_MAX_DISTRACTORS,
  CUSTOM_MAX_TARGETS,
  CUSTOM_MAX_TIME_LIMIT_MS,
  CUSTOM_MIN_TARGETS,
  CUSTOM_MIN_TARGETS_BY_SHAPE,
  CUSTOM_MIN_TIME_LIMIT_MS,
  LAYOUT_UNLOCKS,
  customId,
  customMaxTargetsForPath,
  customPathClosed,
  customPathLength,
  dynamicSwapMsForLevel,
  validateCustomConfig,
  type BoardShape,
  type CustomLevelConfig,
  type CustomShapePoint
} from "../packages/shared/levels";
import { buildCustomLevel, compareCustomDifficulty, describeCustomConfig, sampledSmoothPath, shuffleUnfinishedCells } from "../packages/ui/src/game/levels";
import { initializeSchema } from "../packages/server/services/db";
import {
  customLevelConfig,
  customLevelLeaderboard,
  familyCustomLevels,
  playActivity,
  recordCompletion,
  recordCustomCompletion,
  recordTrackingCompletion,
  recentPlays
} from "../packages/server/services/scores";

// ---- 内容寻址 ID ----

const baseConfig: CustomLevelConfig = {
  shape: "spiral",
  path: null,
  targetCount: 16,
  distractorCount: 2,
  timeLimitMs: 60_000
};
const idA = customId(baseConfig);
assert.match(idA, /^c[a-f0-9]{8}$/);
assert.equal(customId({ ...baseConfig }), idA, "同配置同 ID");
assert.notEqual(customId({ ...baseConfig, targetCount: 17 }), idA, "改配置即新关卡");
assert.notEqual(customId({ ...baseConfig, timeLimitMs: null }), idA);
assert.notEqual(customId({ ...baseConfig, distractorCount: 3 }), idA);

const drawnConfig: CustomLevelConfig = {
  shape: "drawn",
  path: [
    { x: 200, y: 500 },
    { x: 500, y: 200 },
    { x: 800, y: 500 },
    { x: 500, y: 800 }
  ],
  targetCount: 12,
  distractorCount: 0,
  timeLimitMs: null
};
assert.equal(
  customId({ ...drawnConfig, path: drawnConfig.path!.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })) }),
  customId(drawnConfig),
  "路径坐标取整后 ID 稳定"
);

// ---- 校验 ----

assert.equal(validateCustomConfig(baseConfig), null);
assert.equal(validateCustomConfig({ ...baseConfig, targetCount: CUSTOM_MIN_TARGETS - 1 }), "该图形至少需要 4 个数字，最多 49 个");
assert.equal(validateCustomConfig({ ...baseConfig, targetCount: CUSTOM_MAX_TARGETS + 1 }), "该图形至少需要 4 个数字，最多 49 个");
assert.equal(validateCustomConfig({ ...baseConfig, distractorCount: CUSTOM_MAX_DISTRACTORS + 1 }), "干扰项数量需在 0 到 12 之间");
assert.equal(validateCustomConfig({ ...baseConfig, distractorCount: -1 }), "干扰项数量需在 0 到 12 之间");
assert.equal(validateCustomConfig({ ...baseConfig, timeLimitMs: CUSTOM_MIN_TIME_LIMIT_MS - 1 }), "限时需在 10 秒到 10 分钟之间");
assert.equal(validateCustomConfig({ ...baseConfig, timeLimitMs: CUSTOM_MAX_TIME_LIMIT_MS + 1 }), "限时需在 10 秒到 10 分钟之间");
assert.equal(validateCustomConfig({ ...baseConfig, timeLimitMs: null }), null);
assert.equal(validateCustomConfig({ ...baseConfig, shape: "nope" as BoardShape }), "未知的图形类型");

for (const unlock of LAYOUT_UNLOCKS) {
  const min = CUSTOM_MIN_TARGETS_BY_SHAPE[unlock.shape];
  assert.ok(min >= CUSTOM_MIN_TARGETS, `${unlock.shape} 下限不低于全局下限`);
  assert.equal(
    validateCustomConfig({ shape: unlock.shape, path: null, targetCount: min, distractorCount: 0, timeLimitMs: null }),
    null,
    `${unlock.shape} 容纳 ${min} 个数字`
  );
  assert.notEqual(
    validateCustomConfig({ shape: unlock.shape, path: null, targetCount: min - 1, distractorCount: 0, timeLimitMs: null }),
    null,
    `${unlock.shape} 拒绝 ${min - 1} 个数字`
  );
}

// 每个合法预设都必须有独立的触控位置，尤其是星群超过 50 格的情况。
for (const { shape } of LAYOUT_UNLOCKS) {
  for (let n = CUSTOM_MIN_TARGETS_BY_SHAPE[shape]; n <= CUSTOM_MAX_TARGETS; n++) {
    for (let d = 0; d <= CUSTOM_MAX_DISTRACTORS; d++) {
      const spec = buildCustomLevel({ shape, path: null, targetCount: n, distractorCount: d, timeLimitMs: null }, 42);
      assert.equal(new Set(spec.cells.map(c => `${c.x},${c.y}`)).size, n + d, `${shape} ${n}+${d}`);
      assert.ok(spec.cells.every(c => c.visualRadius > 0 && Number.isFinite(c.x + c.y)));
    }
  }
}

// ---- 手绘路径 ----

const straight: CustomShapePoint[] = [
  { x: 100, y: 500 },
  { x: 300, y: 500 },
  { x: 500, y: 500 }
];
assert.equal(validateCustomConfig({ shape: "drawn", path: [straight[0], straight[2]], targetCount: 5, distractorCount: 0, timeLimitMs: null }), null);
assert.equal(customPathLength(straight), 400);
assert.equal(customMaxTargetsForPath(straight), 5);
assert.equal(customPathClosed(straight), false);
const loop: CustomShapePoint[] = [
  { x: 500, y: 220 },
  { x: 780, y: 500 },
  { x: 500, y: 780 },
  { x: 220, y: 500 },
  { x: 505, y: 230 }
];
assert.equal(customPathClosed(loop), true, "首尾接近视为闭合");
assert.equal(
  validateCustomConfig({ shape: "drawn", path: straight, targetCount: 5, distractorCount: 0, timeLimitMs: null }),
  null
);
assert.notEqual(
  validateCustomConfig({ shape: "drawn", path: straight, targetCount: 6, distractorCount: 0, timeLimitMs: null }),
  null,
  "超过路径容量拒绝"
);
const tiny: CustomShapePoint[] = [
  { x: 100, y: 100 },
  { x: 160, y: 110 },
  { x: 120, y: 160 }
];
assert.notEqual(
  validateCustomConfig({ shape: "drawn", path: tiny, targetCount: 4, distractorCount: 0, timeLimitMs: null }),
  null,
  "路径太短放不下 4 个数字"
);
assert.equal(validateCustomConfig({ shape: "drawn", path: null, targetCount: 4, distractorCount: 0, timeLimitMs: null }), "请先绘制一条完整的路径");

// ---- 构建自定义关卡 ----

function assertSpecWellFormed(config: CustomLevelConfig, seed: number) {
  const spec = buildCustomLevel(config, seed);
  const total = config.targetCount + config.distractorCount;
  assert.equal(spec.cells.length, total);
  assert.equal(spec.timeLimitMs, config.timeLimitMs);
  const targets = spec.cells.filter((cell) => cell.kind === "target");
  const distractors = spec.cells.filter((cell) => cell.kind === "distractor");
  assert.equal(targets.length, config.targetCount);
  assert.equal(distractors.length, config.distractorCount);
  assert.deepEqual(
    targets.map((cell) => cell.sequenceValue).sort((a, b) => Number(a) - Number(b)),
    Array.from({ length: config.targetCount }, (_, index) => index + 1)
  );
  // 自定义关干扰项一律单字母（池 24 ≥ 上限 12）。
  assert.ok(distractors.every((cell) => /^[A-Z]$/.test(cell.label)));
  for (const cell of spec.cells) {
    assert.ok(cell.x >= 0 && cell.x <= 1000 && cell.y >= 0 && cell.y <= 1000, "节点不出画布");
  }
  assert.deepEqual(buildCustomLevel(config, seed), spec, "同种子复现");
  return spec;
}

for (const unlock of LAYOUT_UNLOCKS) {
  const min = CUSTOM_MIN_TARGETS_BY_SHAPE[unlock.shape];
  for (const targetCount of [min, Math.min(CUSTOM_MAX_TARGETS, min + 6)]) {
    const spec = assertSpecWellFormed(
      { shape: unlock.shape, path: null, targetCount, distractorCount: 2, timeLimitMs: 90_000 },
      7
    );
    assert.ok(spec.guides.length > 0 || unlock.shape === "grid" || unlock.shape === "hex", `${unlock.shape} 有布局结构线`);
  }
}

const heartPath: CustomShapePoint[] = [
  { x: 500, y: 720 },
  { x: 250, y: 520 },
  { x: 260, y: 300 },
  { x: 430, y: 240 },
  { x: 500, y: 380 },
  { x: 570, y: 240 },
  { x: 740, y: 300 },
  { x: 750, y: 520 }
];
const drawnSpec = assertSpecWellFormed(
  { shape: "drawn", path: heartPath, targetCount: 9, distractorCount: 3, timeLimitMs: 120_000 },
  99
);
assert.equal(drawnSpec.shape, "drawn");
assert.ok(drawnSpec.guides.every((guide) => guide.kind === "path" && guide.dash), "手绘路径渲染为虚线 guide");
for (const cell of drawnSpec.cells) {
  assert.equal(cell.nodeShape, "circle", "手绘节点用圆形白底，避免急转弯处的旋转胶囊");
}

// 还原度：节点必须落在渲染用的平滑曲线上（而非简化折线）。
const denseCurve = sampledSmoothPath(2000, heartPath, false);
for (const cell of drawnSpec.cells) {
  const nearest = Math.min(...denseCurve.map((point) => Math.hypot(point.x - cell.x, point.y - cell.y)));
  assert.ok(nearest < 2, `手绘节点偏离平滑曲线 ${nearest.toFixed(2)}`);
}

// ---- 服务端自定义表 ----

const database = new DatabaseSync(":memory:");
initializeSchema(database);
initializeSchema(database);
for (const uid of ["u1", "u2", "u3"]) {
  database.prepare("INSERT INTO users (uid, username, created_at, last_seen) VALUES (?, ?, 1, 1)").run(uid, uid.toUpperCase());
}

const customConfig: CustomLevelConfig = { shape: "fan", path: null, targetCount: 12, distractorCount: 0, timeLimitMs: 45_000 };
const cid = customId(customConfig);
const configJson = JSON.stringify(customConfig);

const first = recordCustomCompletion(database, "u1", {
  customId: cid, ms: 30_000, errors: 1, seed: 5, playedAt: 1000, submissionId: "a".repeat(32)
}, { configJson });
assert.ok(first);
assert.equal(first.isNewBest, true);
assert.equal(first.plays, 1);
assert.equal(first.isLevelBest, true);
assert.deepEqual(recordCustomCompletion(database, "u1", {
  customId: cid, ms: 30_000, errors: 1, seed: 5, playedAt: 1000, submissionId: "a".repeat(32)
}, { configJson }), first, "相同 submissionId 幂等重放");

const faster = recordCustomCompletion(database, "u2", {
  customId: cid, ms: 25_000, errors: 0, seed: 6, playedAt: 2000, submissionId: "b".repeat(32)
}, { configJson });
assert.equal(faster.isLevelBest, true);
assert.equal(faster.levelBest, 25_000);

const slower = recordCustomCompletion(database, "u1", {
  customId: cid, ms: 35_000, errors: 0, seed: 7, playedAt: 3000, submissionId: "d".repeat(32)
}, { configJson });
assert.equal(slower.isNewBest, false);
assert.equal(slower.best, 30_000);
assert.equal(slower.plays, 2);

assert.equal(recordCustomCompletion(database, "u1", {
  customId: cid, ms: 36_000, errors: 0, seed: 7, playedAt: 3000, submissionId: "d".repeat(32)
}, { configJson }), null, "submissionId 复用不同成绩拒绝");

const stored = customLevelConfig(database, cid);
assert.equal(stored?.name, "", "关卡名称仅留在本机");

const board = customLevelLeaderboard(database, cid);
assert.deepEqual(board.map((row) => row.uid), ["u2", "u1"]);
assert.deepEqual(board.map((row) => row.rank), [1, 2]);

recordCustomCompletion(database, "u3", {
  customId: cid, ms: 40_000, errors: 2, seed: 8, playedAt: 4000, submissionId: "e".repeat(32)
}, { configJson });
assert.equal(customLevelConfig(database, cid)!.name, "", "注册幂等，名称不被覆盖");

const family = familyCustomLevels(database);
assert.equal(family.length, 1);
assert.equal(family[0].players, 3);
assert.equal(family[0].fastestMs, 25_000);

// 最近成绩合并自定义关：自定义行 id 为负、带名称，游标分页不重复。
recordCompletion(database, "u1", { level: 3, ms: 9000, errors: 0, seed: 1, playedAt: 5000, submissionId: "f".repeat(32) }, "v3");
const mixed = recentPlays(database, "u1", 10);
assert.ok(mixed.plays.some((play) => play.customId === cid && play.customName === "" && play.id < 0));
assert.ok(mixed.plays.some((play) => play.level === 3 && !play.customId));
const pageOne = recentPlays(database, "u1", 1);
assert.equal(pageOne.plays.length, 1);
assert.equal(pageOne.plays[0].level, 3, "最新一条是系统关");
const pageTwo = recentPlays(database, "u1", 10, pageOne.nextCursor!);
assert.ok(!pageTwo.plays.some((play) => play.id === pageOne.plays[0].id), "游标翻页不重复");
assert.ok(pageTwo.plays.some((play) => play.customId === cid), "后续页包含自定义成绩");

// 有自定义与追踪记录时，分页游标为负数也必须可用（me-plays/player-plays 的游标校验已放开）。
recordTrackingCompletion(database, "u1", { level: 7, ms: 15000, errors: 0, seed: 2, playedAt: 6000, submissionId: "9".repeat(32) });
const mixedPage = recentPlays(database, "u1", 2);
assert.equal(mixedPage.plays.length, 2);
assert.ok(mixedPage.nextCursor !== null);
const afterMixed = recentPlays(database, "u1", 10, mixedPage.nextCursor!);
assert.ok(afterMixed.plays.length > 0);
assert.ok(!afterMixed.plays.some((play) => play.id === mixedPage.plays[0].id && play.id === mixedPage.plays[1].id), "翻页不重复");
const customFirstPage = recentPlays(database, "u1", 1);
const afterCustomPage = recentPlays(database, "u1", 10, customFirstPage.nextCursor!);
assert.ok(afterCustomPage.plays.length > 0, "自定义/追踪关的负数游标可继续翻页");
assert.equal(playActivity(database, "u1").totalPlays, recentPlays(database, "u1", 50).plays.length);
database.close();

// ---- 难度排序 ----

const ordered: CustomLevelConfig[] = [
  { ...baseConfig, targetCount: 16, distractorCount: 2, timeLimitMs: null },
  { ...baseConfig, targetCount: 9, distractorCount: 2, timeLimitMs: 30_000 },
  { ...baseConfig, targetCount: 9, distractorCount: 0, timeLimitMs: 30_000 },
  { ...baseConfig, targetCount: 9, distractorCount: 2, timeLimitMs: 300_000 }
];
ordered.sort(compareCustomDifficulty);
assert.deepEqual(
  ordered.map((config) => [config.targetCount, config.distractorCount, config.timeLimitMs]),
  [
    [9, 0, 30_000],
    [9, 2, 300_000],
    [9, 2, 30_000],
    [16, 2, null]
  ],
  "由易到难：数字数 → 干扰数 → 不限时最易、限时越短越难"
);
assert.equal(describeCustomConfig(baseConfig), "16 个数字 · 2 个干扰项 · 限时 60 秒");
assert.equal(describeCustomConfig({ ...baseConfig, distractorCount: 0, timeLimitMs: null }), "16 个数字 · 不限时");

// ---- 动态交换配置与兼容性 ----

assert.equal(customId(baseConfig), idA, "旧静态配置 ID 不变");
assert.notEqual(customId({ ...baseConfig, dynamicSwapMs: 5000 }), idA, "动态配置是新 ID");
assert.equal(validateCustomConfig({ ...baseConfig, dynamicSwapMs: 5000 }), null);
assert.equal(validateCustomConfig({ ...baseConfig, dynamicSwapMs: null }), null);
assert.notEqual(validateCustomConfig({ ...baseConfig, dynamicSwapMs: 1000 }), null);
assert.notEqual(validateCustomConfig({ ...baseConfig, dynamicSwapMs: 31_000 }), null);
assert.equal(describeCustomConfig({ ...baseConfig, dynamicSwapMs: 5000 }), "16 个数字 · 2 个干扰项 · 限时 60 秒 · 每 5 秒重排");
assert.equal(dynamicSwapMsForLevel(500), null, "经典静态关无重排");
assert.equal(dynamicSwapMsForLevel(501), 10_000);
assert.equal(dynamicSwapMsForLevel(551), 6_000);
assert.equal(dynamicSwapMsForLevel(600), 5_000);

// ---- 动态重排逻辑 ----

const dynamicSpec = buildCustomLevel(baseConfig, 7);
const before = dynamicSpec.cells.map((cell) => ({ ...cell }));
const shuffledBoard = shuffleUnfinishedCells(before, dynamicSpec.shape, 3, 42, 0);
assert.deepEqual(shuffleUnfinishedCells(before, dynamicSpec.shape, 3, 42, 0), shuffledBoard, "同 seed 同序号复现");
assert.equal(shuffledBoard.length, before.length, "格子数量不变");
assert.deepEqual(
  shuffledBoard.map((cell) => cell.id).sort(),
  before.map((cell) => cell.id).sort(),
  "id 集合不变"
);
assert.deepEqual(
  shuffledBoard.map((cell) => cell.sequenceValue).filter(Boolean).sort((a, b) => Number(a) - Number(b)),
  before.map((cell) => cell.sequenceValue).filter(Boolean).sort((a, b) => Number(a) - Number(b)),
  "数字内容不丢"
);
const fixed = before.filter((cell) => cell.kind === "target" && (cell.sequenceValue ?? 0) < 3);
assert.ok(fixed.length > 0, "存在已完成格子");
for (const cell of fixed) {
  const after = shuffledBoard.find((item) => item.id === cell.id)!;
  assert.equal(after.x, cell.x, "已完成格子横向不动");
  assert.equal(after.y, cell.y, "已完成格子纵向不动");
  assert.equal(after.label, cell.label, "已完成格子内容不动");
}
const movedSomething = shuffledBoard.some((cell, index) => {
  const original = before.find((item) => item.id === cell.id)!;
  return cell.x !== original.x || cell.y !== original.y || before.indexOf(original) !== index;
});
assert.ok(movedSomething, "未完成格子确实被重排");
const noDistractorSpec = buildCustomLevel({ ...baseConfig, distractorCount: 0 }, 7);
assert.deepEqual(
  shuffleUnfinishedCells(noDistractorSpec.cells, noDistractorSpec.shape, baseConfig.targetCount, 42, 0),
  noDistractorSpec.cells,
  "只剩一个未完成目标时不重排"
);

// ---- 动态交换配置与兼容性（旧断言保留区） ----

console.log("custom level tests passed: id, validation, drawn geometry, custom tables");
