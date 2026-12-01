import assert from "node:assert/strict";
import { MAX_LEVEL, TIMED_FROM_LEVEL, levelProfileForLevel } from "../packages/shared/levels";
import { formatCountdown, formatElapsed, rateTime } from "../packages/ui/src/game/format";

assert.equal(formatElapsed(125_678), "125.6s");
assert.equal(formatElapsed(60_000), "60.0s");
assert.equal(formatElapsed(59_999), "59.9s");
assert.equal(formatElapsed(1_000), "1.0s");
assert.equal(formatElapsed(999), "0.9s");
assert.equal(formatElapsed(0), "0.0s");
assert.equal(formatElapsed(-1), "0.0s");

assert.equal(formatCountdown(60_000), "01:00");
assert.equal(formatCountdown(59_000), "00:59");
assert.equal(formatCountdown(1_001), "00:02");
assert.equal(formatCountdown(1_000), "00:01");
assert.equal(formatCountdown(1), "00:01");
assert.equal(formatCountdown(0), "00:00");
assert.equal(formatCountdown(-1), "00:00");

assert.deepEqual(rateTime(0, 0, null), { stars: 1, secondsToNextStar: null });
for (let level = 1; level <= MAX_LEVEL; level += 1) {
  const { targetCount, timeLimitMs } = levelProfileForLevel(level);
  const rate = (ms: number) => rateTime(ms, targetCount, timeLimitMs);
  let threeStarMs = targetCount * 1000;
  let twoStarMs = targetCount * 1800;
  if (level >= TIMED_FROM_LEVEL) {
    assert.ok(timeLimitMs !== null);
    threeStarMs = Math.floor(timeLimitMs * 3 / 5);
    twoStarMs = Math.floor(timeLimitMs * 17 / 20);
    assert.equal(rate(timeLimitMs - 1).stars, 1, `第 ${level} 关压线通关应得一星`);
  } else {
    assert.equal(timeLimitMs, null);
  }

  assert.deepEqual(rate(threeStarMs), { stars: 3, secondsToNextStar: null });
  assert.deepEqual(rate(threeStarMs + 1), { stars: 2, secondsToNextStar: 0.1 });
  assert.equal(rate(twoStarMs).stars, 2);
  assert.deepEqual(rate(twoStarMs + 100), { stars: 1, secondsToNextStar: 0.1 });
  assert.deepEqual(rate(twoStarMs + 101), { stars: 1, secondsToNextStar: 0.2 });
}

console.log(`clock and star rating tests passed for ${MAX_LEVEL} levels`);
