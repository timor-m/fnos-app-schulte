import assert from "node:assert/strict";
import { firstPlayableLevel, isValidScoreTime, MAX_LEVEL } from "../packages/shared/levels";
import {
  loadTrackingRecords, mergeTrackingBestTimes, loadCustomLibrary, saveCustomLevel, loadCustomRecords,
  bestTime, clearAllData, completedLevels, enqueueScore, hasSeenTimedWarmup, highestUnseenLayoutUnlock,
  markLayoutUnlockSeen, markTimedWarmupSeen, mergeBestTimes, nextTrainingLevel, pendingScores,
  rememberRecentPlay, removePendingScore, saveRecord, seenLayoutUnlocks, setScoreOwner
} from "../packages/ui/src/game/storage";

const values = new Map<string, string>();
let blocked = false;
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    get length() { return values.size; },
    key(index: number) { return [...values.keys()][index] ?? null; },
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) {
      if (blocked) throw new Error("quota");
      values.set(key, value);
    },
    removeItem(key: string) { values.delete(key); }
  }
});

values.set("schulte:records:v3", JSON.stringify({ "lv:3": 800 }));
assert.deepEqual([499, 500, 3_600_000, 3_600_001].map(isValidScoreTime), [false, true, true, false]);
setScoreOwner("child:a");
assert.equal(hasSeenTimedWarmup(), false);
markTimedWarmupSeen();
assert.equal(bestTime(3), null, "old shared records cannot be attributed to the first account");
saveRecord(8, 22000, "v2");
saveRecord(8, 18000);
assert.equal(bestTime(8, "v2"), 22000);
assert.equal(bestTime(8), 18000);
assert.equal(highestUnseenLayoutUnlock(new Set([149])), null, "a shared challenge does not unlock earlier milestones");
const milestones = new Set([100, 450]);
assert.equal(highestUnseenLayoutUnlock(milestones)?.level, 451);
markLayoutUnlockSeen(451, milestones);
assert.equal(highestUnseenLayoutUnlock(milestones), null);
assert.deepEqual([...seenLayoutUnlocks()], [101, 451]);
assert.equal(highestUnseenLayoutUnlock(new Set([150]))?.level, 151, "a milestone skipped earlier can still be announced when earned");

const play = { level: 1, ms: 6100, errors: 1, seed: 9 };
const first = enqueueScore(play);
const second = enqueueScore(play);
assert.notEqual(first.score.submissionId, second.score.submissionId, "two real completions both count");
assert.deepEqual(new Set(pendingScores().map(s => s.submissionId)), new Set([first, second].map(v => v.score.submissionId)));
assert.equal(first.persisted, true);
assert.equal(bestTime(1), 6100);
mergeBestTimes([{level: 1, bestMs: 8400}, {level: 2, bestMs: 7300}]);
assert.deepEqual([...completedLevels()].sort(), [1, 2, 8]);
setScoreOwner("child:b");
assert.equal(hasSeenTimedWarmup(), false, "each account gets its own first timed warmup");
assert.equal(pendingScores().length, 0);
assert.deepEqual([...completedLevels()], []);
assert.equal(seenLayoutUnlocks().size, 0);
setScoreOwner(null);
assert.throws(() => enqueueScore(play));
assert.equal(bestTime(8), null);
setScoreOwner("child:a");
assert.equal(hasSeenTimedWarmup(), true);
removePendingScore(first.score);
assert.equal(pendingScores().length, 1);
clearAllData();
assert.equal(hasSeenTimedWarmup(), false, "clearing the training cache also resets the warmup offer");
assert.equal(pendingScores().length, 1, "clearing cached bests preserves pending attempts");
removePendingScore(second.score);
assert.equal(bestTime(1), null);
blocked = true;
const transient = enqueueScore(play);
assert.equal(transient.persisted, false);
assert.equal(pendingScores()[0].submissionId, transient.score.submissionId);
mergeBestTimes([{ level: 3, bestMs: 6000 }]);
assert.equal(bestTime(3), 6000, "server data remains usable when storage is full");
removePendingScore(transient.score);
assert.equal(pendingScores().length, 0);

blocked = false;
setScoreOwner("resuming");
const sparse = new Set([20, 21, 88, 100, 149, 500]);
assert.equal(nextTrainingLevel(new Set([20])), 21, "the only completed level in a legacy cache is also its latest");
assert.equal(nextTrainingLevel(sparse), 1, "old bests do not imply which level was played last");
rememberRecentPlay({ level: 88, playedAt: 100 });
rememberRecentPlay({ level: 20, playedAt: 200 });
rememberRecentPlay({ level: 88, playedAt: 150 });
assert.equal(nextTrainingLevel(sparse), 22, "a recent repeat of a lower level wins over an older high score");
const offline = enqueueScore({ ...play, level: 149 });
assert.equal(nextTrainingLevel(sparse), 150, "newer offline play wins over an older server response");
rememberRecentPlay({ level: 100, playedAt: offline.score.playedAt + 1 });
assert.equal(nextTrainingLevel(sparse), 101, "newer server history wins over an older pending play");
removePendingScore(offline.score);
assert.equal(nextTrainingLevel(sparse), 101, "synced history remains available offline");
assert.equal(firstPlayableLevel(sparse, 500), 501);
assert.equal(firstPlayableLevel(new Set([...sparse, MAX_LEVEL]), MAX_LEVEL), 1);
assert.equal(firstPlayableLevel(new Set(Array.from({ length: MAX_LEVEL }, (_, i) => i + 1)), 20), MAX_LEVEL);
setScoreOwner("someone-else");
assert.equal(nextTrainingLevel(sparse), 1);
rememberRecentPlay({ level: 149, playedAt: offline.score.playedAt + 2 }, "resuming");
assert.equal(nextTrainingLevel(sparse), 1, "a late sync response belongs to the account that completed the play");
setScoreOwner("resuming");
assert.equal(nextTrainingLevel(sparse), 150);
clearAllData();
assert.equal(nextTrainingLevel(sparse), 1, "clearing cached data removes the remembered cursor");
setScoreOwner("mixed");
values.set("schulte:user:mixed:records:v3", JSON.stringify({ 0: 1000, 18: 4000, 22: 8000 }));
values.set("schulte:tracking-best:42", "11000");
rememberRecentPlay({ level: 22, playedAt: 100 });
const draft = { name: "草稿", config: { shape: "grid", targetCount: 9, path: null, distractorCount: 0, timeLimitMs: null }, addedAt: 123 } as const;
blocked = true;
assert.equal(saveCustomLevel("draft", draft), false);
assert.deepEqual(loadCustomLibrary().draft, draft, "a temporary save remains playable during the session");
blocked = false;
assert.equal(saveCustomLevel("draft", draft), true);
mergeTrackingBestTimes([{ level: 7, bestMs: 5500 }]);
enqueueScore({ ...play, level: 0, tracking: 3 });
enqueueScore({ ...play, level: 0, custom: "draft" });
assert.deepEqual([...completedLevels()], [18, 22]);
assert.equal(nextTrainingLevel(completedLevels()), 23);
assert.deepEqual(loadTrackingRecords(), { 7: 5500, 3: play.ms });
setScoreOwner("mixed-other");
assert.deepEqual(loadTrackingRecords(), {});
assert.deepEqual(loadCustomLibrary(), {});
setScoreOwner("mixed");
clearAllData();
assert.deepEqual(loadTrackingRecords(), { 3: play.ms });
assert.equal(loadCustomLibrary().draft.name, "草稿");
assert.equal(loadCustomRecords().draft, play.ms);
assert.equal(pendingScores().length, 2);
assert.equal(completedLevels().size, 0);
console.log("storage tests passed: account isolation, historic data, pending scores, continuation and layout milestones");
