import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { initializeSchema } from "../packages/server/services/db";
import { recordTrackingCompletion, trackingLevelLeaderboard, trackingLevelsOverview } from "../packages/server/services/scores";
import {
  MAX_TRACKING_LEVEL,
  isTrackingUnlocked,
  isValidTrackingLevel,
  trackingParMs,
  trackingProfile,
  trackingStars,
  trackingTotalLimit
} from "../packages/shared/tracking";

const first = trackingProfile(1);
assert.equal(first.targetCount, 6);
assert.equal(first.observeMs, 5000);
assert.equal(first.seekMs, 10000);
assert.equal(first.speed, 40, "第 1 关就有基础移动速度");
assert.equal(first.distractorCount, 0);
assert.equal(first.noise, 0);
assert.equal(first.totalLimitMs, null);
assert.equal(first.shape, "grid");

const last = trackingProfile(MAX_TRACKING_LEVEL);
assert.equal(last.targetCount, 42);
assert.equal(last.observeMs, 2000);
assert.equal(last.seekMs, 3000);
assert.equal(last.distractorCount, 10);
assert.equal(last.totalLimitMs, Math.round(42 * 1800));
assert.ok(last.noise === 1);
assert.ok(last.speed >= 199);

let previousCount = 0;
let previousObserve = Infinity;
let previousSeek = Infinity;
let previousNoise = -1;
for (let level = 1; level <= MAX_TRACKING_LEVEL; level += 1) {
  const profile = trackingProfile(level);
  assert.ok(isValidTrackingLevel(level));
  assert.ok(profile.targetCount >= 6 && profile.targetCount <= 42, `第 ${level} 关数字量`);
  assert.ok(profile.targetCount >= previousCount, `第 ${level} 关数字量不回退`);
  assert.ok(profile.observeMs <= previousObserve, `第 ${level} 关观察时长递减`);
  assert.ok(profile.seekMs <= previousSeek, `第 ${level} 关选牌时长递减`);
  assert.ok(profile.observeMs >= 2000 && profile.observeMs <= 5000);
  assert.ok(profile.seekMs >= 3000 && profile.seekMs <= 10000);
  assert.ok(profile.distractorCount >= 0 && profile.distractorCount <= 10);
  assert.ok(profile.noise >= 0 && profile.noise <= 1);
  assert.ok(profile.noise >= previousNoise - 1e-9, `第 ${level} 关噪音不减弱`);
  if (level < 151) assert.equal(profile.distractorCount, 0, `第 ${level} 关不应有字母`);
  if (level < 201) assert.equal(profile.noise, 0, `第 ${level} 关不应有噪音`);
  if (level < 401) assert.equal(profile.totalLimitMs, null, `第 ${level} 关不应有总限时`);
  else assert.ok((profile.totalLimitMs ?? 0) > 0, `第 ${level} 关应有总限时`);
  previousCount = profile.targetCount;
  previousObserve = profile.observeMs;
  previousSeek = profile.seekMs;
  previousNoise = profile.noise;
}

assert.ok(isTrackingUnlocked(1, new Set()));
assert.ok(isTrackingUnlocked(5, new Set()));
assert.equal(isTrackingUnlocked(6, new Set()), false);
assert.ok(isTrackingUnlocked(6, new Set([5])));
assert.equal(isTrackingUnlocked(7, new Set([5])), false);

assert.ok(trackingParMs(1, 6) > trackingParMs(500, 42) / 6, "基准随难度收紧");
assert.equal(trackingStars(1000, 1, 6), 3);
assert.equal(trackingStars(trackingParMs(1, 6), 1, 6), 2);
assert.equal(trackingStars(trackingParMs(1, 6) * 2, 1, 6), 1);
assert.equal(trackingTotalLimit(400, 30), null);
assert.ok(trackingTotalLimit(500, 42)! < trackingTotalLimit(450, 32)! + 10000);

console.log("tracking profile tests passed: 500 levels, continuous difficulty curve");

const db = new DatabaseSync(":memory:");
initializeSchema(db);
for (const uid of ["u1", "u2"]) {
  db.prepare("INSERT INTO users (uid, username, created_at, last_seen) VALUES (?, ?, 1, 1)").run(uid, uid.toUpperCase());
}
const firstPlay = recordTrackingCompletion(db, "u1", { level: 3, ms: 12000, errors: 0, seed: 1, playedAt: 1000, submissionId: "a".repeat(32) });
assert.ok(firstPlay && firstPlay.isNewBest && firstPlay.plays === 1 && firstPlay.isLevelBest);
assert.deepEqual(recordTrackingCompletion(db, "u1", { level: 3, ms: 12000, errors: 0, seed: 1, playedAt: 1000, submissionId: "a".repeat(32) }), firstPlay, "幂等重放");
recordTrackingCompletion(db, "u2", { level: 3, ms: 10000, errors: 0, seed: 2, playedAt: 2000, submissionId: "b".repeat(32) });
const board = trackingLevelLeaderboard(db, 3);
assert.deepEqual(board.map((row) => row.uid), ["u2", "u1"]);
const overview = trackingLevelsOverview(db);
assert.equal(overview.length, 1);
assert.equal(overview[0].players, 2);
assert.equal(overview[0].fastestMs, 10000);
db.close();
console.log("tracking records tests passed: idempotent submit, level board, overview");
