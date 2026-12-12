import assert from "node:assert/strict";
import { evaluate, evaluationScore } from "../packages/shared/evaluation";

assert.equal(evaluationScore({ classicCompleted: 0, classicStars: 0, customCompleted: 0, trackingCompleted: 0 }), 0);
assert.equal(evaluationScore({ classicCompleted: 500, classicStars: 1500, customCompleted: 10, trackingCompleted: 20 }), 5000 + 4500 + 150 + 240);

const zero = evaluate({ classicCompleted: 0, classicStars: 0, customCompleted: 0, trackingCompleted: 0 });
assert.equal(zero.title, "初识");
assert.equal(zero.nextTitle, "入门");
assert.equal(zero.nextScore, 100);
assert.equal(zero.ratio, 0);

const mid = evaluate({ classicCompleted: 30, classicStars: 40, customCompleted: 0, trackingCompleted: 0 });
assert.equal(mid.title, "熟练");
assert.equal(mid.score, 420);
assert.equal(mid.nextTitle, "进阶");
assert.ok(Math.abs(mid.ratio - (420 - 400) / 600) < 1e-9);

const top = evaluate({ classicCompleted: 500, classicStars: 1500, customCompleted: 0, trackingCompleted: 0 });
assert.equal(top.title, "传奇");
assert.equal(top.nextTitle, null);
assert.equal(top.nextScore, null);
assert.equal(top.ratio, 1);

const boundary = evaluate({ classicCompleted: 10, classicStars: 0, customCompleted: 0, trackingCompleted: 0 });
assert.equal(boundary.title, "入门");
assert.equal(boundary.score, 100);

console.log("evaluation tests passed: score formula, level boundaries, progress ratio");
