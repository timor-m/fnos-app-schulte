import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { recentPlays, recordCompletion } from "../packages/server/services/scores";
import { initializeSchema } from "../packages/server/services/db";

const database = new DatabaseSync(":memory:");
database.exec(`
  CREATE TABLE users (
    uid TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  );
  CREATE TABLE plays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT NOT NULL,
    level INTEGER NOT NULL,
    ms INTEGER NOT NULL,
    errors INTEGER NOT NULL DEFAULT 0,
    seed INTEGER,
    played_at INTEGER NOT NULL
  );
  CREATE TABLE bests (
    uid TEXT NOT NULL,
    level INTEGER NOT NULL,
    best_ms INTEGER NOT NULL,
    plays INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (uid, level)
  );
  INSERT INTO users VALUES ('legacy-user', '旧玩家', 1, 1);
  INSERT INTO plays (uid, level, ms, errors, seed, played_at)
  VALUES ('legacy-user', 12, 12345, 1, 42, 1000);
  INSERT INTO bests VALUES ('legacy-user', 12, 12345, 3, 1000);
`);

initializeSchema(database);
initializeSchema(database);

const columns = database.prepare("PRAGMA table_info(plays)").all() as Array<{ name: string }>;
assert.ok(columns.some((column) => column.name === "ruleset"));
assert.equal(
  (database.prepare("SELECT ruleset FROM plays WHERE uid = 'legacy-user'").get() as { ruleset: string }).ruleset,
  "v2"
);
assert.deepEqual(
  { ...database.prepare("SELECT ruleset, level, best_ms, plays FROM bests_rulesets WHERE uid = 'legacy-user'").get() },
  { ruleset: "v2", level: 12, best_ms: 12345, plays: 3 }
);
assert.equal(
  (database.prepare("SELECT COUNT(*) AS count FROM bests_rulesets WHERE ruleset = 'v3'").get() as { count: number }).count,
  0
);

const attempt = { level: 12, ms: 11000, errors: 1, seed: 123, playedAt: 2000, submissionId: "b".repeat(32) };
const newResult = recordCompletion(database, "legacy-user", attempt, "v3");
assert.ok(newResult);
assert.equal(newResult.plays, 4);
assert.deepEqual(recordCompletion(database, "legacy-user", attempt, "v3"), newResult);
assert.equal(recordCompletion(database, "legacy-user", { ...attempt, level: 9 }, "v3"), null);
assert.equal(recordCompletion(database, "other", attempt, "v3")?.plays, 1, "keys are scoped to a player");
recordCompletion(database, "legacy-user", { ...attempt, playedAt: 500, submissionId: "a".repeat(32) }, "v3");
const page = recentPlays(database, "legacy-user", 1);
assert.deepEqual(page.plays.map(p => p.playedAt), [2000]);
const otherPage = recentPlays(database, "legacy-user", 3, page.nextCursor!);
assert.deepEqual(otherPage.plays.map(p => p.playedAt), [1000, 500], "late offline uploads keep their training date");
database.exec(`CREATE TRIGGER fail_best BEFORE INSERT ON bests_rulesets BEGIN SELECT RAISE(ABORT, 'test'); END;`);
assert.throws(() => recordCompletion(database, "legacy-user", { ...attempt, submissionId: "c".repeat(32) }, "v3"));
assert.equal(database.prepare("SELECT COUNT(*) AS n FROM plays WHERE submission_id = ?").get("c".repeat(32))!.n, 0);
database.exec("DROP TRIGGER fail_best");

// 旧版本删号后遗留的成绩应清除，其他成员仍能使用同一个配置。
database.exec(`
  INSERT INTO custom_levels VALUES ('c12345678', '{}', '本机名称', 'local-deleted', 1);
  INSERT INTO custom_bests VALUES ('local-deleted', 'c12345678', 1000, 1, 1);
  INSERT INTO custom_bests VALUES ('legacy-user', 'c12345678', 2000, 1, 1);
  INSERT INTO tracking_bests VALUES ('local-deleted', 1, 1000, 1, 1);
  INSERT INTO tracking_plays(uid,level,ms,played_at) VALUES ('local-deleted',1,1000,1);
  INSERT INTO custom_plays(uid,custom_id,ms,played_at) VALUES ('local-deleted','c12345678',1000,1);
`);
initializeSchema(database);
for (const table of ["tracking_plays", "tracking_bests", "custom_plays", "custom_bests"]) {
  assert.equal(database.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE uid='local-deleted'`).get()!.n, 0);
}
assert.equal(database.prepare("SELECT COUNT(*) AS n FROM custom_bests WHERE uid='legacy-user'").get()!.n, 1);
const shared = database.prepare("SELECT name, created_by FROM custom_levels WHERE id='c12345678'").get()!;
assert.equal(shared.name, "");
assert.equal(shared.created_by, "");
database.close();
console.log("database migration test passed: legacy records preserved as v2");
