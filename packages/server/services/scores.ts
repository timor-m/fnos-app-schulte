import type { DatabaseSync } from "node:sqlite";

export type MergedBestRecord = {
  level: number;
  bestMs: number;
  plays: number;
  isFastest: boolean;
};

export function mergedRecordsForUser(database: DatabaseSync, uid: string): MergedBestRecord[] {
  const rows = database
    .prepare(
      `WITH merged AS (
         SELECT uid, level, MIN(best_ms) AS bestMs, SUM(plays) AS plays
         FROM bests_rulesets
         GROUP BY uid, level
       ), fastest AS (
         SELECT level, MIN(bestMs) AS fastestMs
         FROM merged
         GROUP BY level
       )
       SELECT merged.level, merged.bestMs, merged.plays,
              CASE WHEN merged.bestMs = fastest.fastestMs THEN 1 ELSE 0 END AS isFastest
       FROM merged
       JOIN fastest ON fastest.level = merged.level
       WHERE merged.uid = ?
       ORDER BY merged.level`
    )
    .all(uid) as Array<Omit<MergedBestRecord, "isFastest"> & { isFastest: number }>;
  return rows.map((row) => ({ ...row, isFastest: row.isFastest === 1 }));
}

export function mergedBestForLevel(
  database: DatabaseSync,
  uid: string,
  level: number
): { bestMs: number | null; plays: number } {
  const row = database
    .prepare(
      `SELECT MIN(best_ms) AS bestMs, COALESCE(SUM(plays), 0) AS plays
       FROM bests_rulesets
       WHERE uid = ? AND level = ?`
    )
    .get(uid, level) as { bestMs: number | null; plays: number };
  return row;
}

export function mergedFastestForLevel(database: DatabaseSync, level: number): number | null {
  const row = database
    .prepare("SELECT MIN(best_ms) AS bestMs FROM bests_rulesets WHERE level = ?")
    .get(level) as { bestMs: number | null };
  return row.bestMs;
}

export function mergedLevelLeaderboard(database: DatabaseSync, level: number): Array<Record<string, unknown>> {
  return database
    .prepare(
      `SELECT u.uid, u.username,
              RANK() OVER (ORDER BY MIN(b.best_ms)) AS rank,
              MIN(b.best_ms) AS bestMs,
              SUM(b.plays) AS plays,
              MAX(b.updated_at) AS updatedAt
       FROM bests_rulesets b
       JOIN users u ON u.uid = b.uid
       WHERE b.level = ?
       GROUP BY u.uid, u.username
       ORDER BY bestMs ASC, u.uid
       LIMIT 50`
    )
    .all(level) as Array<Record<string, unknown>>;
}

export function mergedOverallLeaderboard(database: DatabaseSync): Array<Record<string, unknown>> {
  return database
    .prepare(
      `WITH merged AS (
         SELECT uid, level,
                MIN(best_ms) AS best_ms,
                SUM(plays) AS plays,
                MAX(updated_at) AS updated_at
         FROM bests_rulesets
         GROUP BY uid, level
       )
       SELECT u.uid, u.username,
              RANK() OVER (ORDER BY COUNT(b.level) DESC, AVG(b.best_ms)) AS rank,
              COUNT(b.level) AS completed,
              COALESCE(SUM(b.plays), 0) AS totalPlays,
              COALESCE(AVG(b.best_ms), 0) AS avgBestMs,
              COALESCE(SUM(b.best_ms), 0) AS totalBestMs,
              MAX(b.updated_at) AS lastActive
       FROM users u
       JOIN merged b ON b.uid = u.uid
       GROUP BY u.uid, u.username
       ORDER BY completed DESC, avgBestMs ASC, u.uid
       LIMIT 50`
    )
    .all() as Array<Record<string, unknown>>;
}

export function mergedOverallRankForUser(database: DatabaseSync, uid: string): number | null {
  const row = database
    .prepare(
      `WITH merged AS (
         SELECT uid, level,
                MIN(best_ms) AS best_ms,
                SUM(plays) AS plays
         FROM bests_rulesets
         GROUP BY uid, level
       ), overall AS (
         SELECT uid,
                COUNT(level) AS completed,
                AVG(best_ms) AS avgBestMs
         FROM merged
         GROUP BY uid
       ), ranked AS (
         SELECT uid,
                RANK() OVER (ORDER BY completed DESC, avgBestMs ASC) AS rank
         FROM overall
       )
       SELECT rank FROM ranked WHERE uid = ?`
    )
    .get(uid) as { rank: number } | undefined;
  return row?.rank ?? null;
}

// The play and its aggregate must either both be committed or both be retried.
export function recordCompletion(
  db: DatabaseSync,
  uid: string,
  play: { level: number; ms: number; errors: number; seed: number | null; playedAt: number; submissionId: string | null },
  ruleset: string
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = mergedBestForLevel(db, uid, play.level);
    const isNewBest = previous.bestMs === null || play.ms < previous.bestMs;
    const insert = db.prepare(
      `INSERT INTO plays (uid, level, ms, errors, seed, played_at, ruleset, submission_id, was_new_best)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid, submission_id) DO NOTHING`
    ).run(uid, play.level, play.ms, play.errors, play.seed, play.playedAt, ruleset, play.submissionId, Number(isNewBest));
    let newBest = isNewBest;
    if (insert.changes) {
      db.prepare(
        `INSERT INTO bests_rulesets (uid, ruleset, level, best_ms, plays, updated_at) VALUES (?, ?, ?, ?, 1, ?)
         ON CONFLICT(uid, ruleset, level) DO UPDATE SET best_ms = MIN(best_ms, excluded.best_ms),
         plays = plays + 1, updated_at = MAX(updated_at, excluded.updated_at)`
      ).run(uid, ruleset, play.level, play.ms, play.playedAt);
    } else {
      const original = db.prepare(
        "SELECT was_new_best FROM plays WHERE uid = ? AND submission_id = ? AND level = ? AND ms = ? AND errors = ? AND seed IS ? AND ruleset = ?"
      ).get(uid, play.submissionId, play.level, play.ms, play.errors, play.seed, ruleset) as { was_new_best: number } | undefined;
      if (!original) {
        db.exec("ROLLBACK");
        return null;
      }
      newBest = Boolean(original.was_new_best) && previous.bestMs === play.ms;
    }
    const levelBest = mergedFastestForLevel(db, play.level)!;
    db.exec("COMMIT");
    return {
      best: Math.min(previous.bestMs ?? play.ms, play.ms),
      isNewBest: newBest,
      plays: previous.plays + Number(insert.changes),
      levelBest,
      isLevelBest: play.ms === levelBest
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// 最近成绩合并系统关与自定义关：自定义行 id 取负，与 plays 自增 id 区分（游标分页沿用 (played_at, id)）。
const RECENT_PLAYS_SOURCE = `
  SELECT id, uid, level, ms, errors, played_at, NULL AS custom_id, NULL AS custom_name FROM plays
  UNION ALL
  SELECT -p.id AS id, p.uid, 0 AS level, p.ms, p.errors, p.played_at, p.custom_id, l.name AS custom_name
  FROM custom_plays p LEFT JOIN custom_levels l ON l.id = p.custom_id
  UNION ALL
  SELECT -1000000 - p.id AS id, p.uid, p.level, p.ms, p.errors, p.played_at, 'tracking' AS custom_id, '追踪挑战' AS custom_name
  FROM tracking_plays p
`;

export function recentPlays(db: DatabaseSync, uid: string, limit: number, cursor?: number) {
  const before = cursor === undefined
    ? ""
    : `AND (played_at, id) < (SELECT played_at, id FROM (${RECENT_PLAYS_SOURCE}) WHERE uid = ? AND id = ?)`;
  const params = cursor === undefined ? [uid, limit + 1] : [uid, uid, cursor, limit + 1];
  const rows = db.prepare(
    `SELECT id, level, ms, errors, played_at AS playedAt, custom_id AS customId, custom_name AS customName
     FROM (${RECENT_PLAYS_SOURCE}) WHERE uid = ? ${before} ORDER BY played_at DESC, id DESC LIMIT ?`
  ).all(...params) as Array<{ id: number; level: number; ms: number; errors: number; playedAt: number; customId: string | null; customName: string | null }>;
  const plays = rows.slice(0, limit);
  return { plays, nextCursor: rows.length > limit ? plays[plays.length - 1].id : null };
}

export function playActivity(db: DatabaseSync, uid: string) {
  return db.prepare(
    `SELECT COUNT(*) AS totalPlays, COUNT(CASE WHEN played_at >= ? THEN 1 END) AS weekPlays,
            MAX(played_at) AS lastActive
     FROM (SELECT played_at FROM plays WHERE uid = ?
           UNION ALL SELECT played_at FROM custom_plays WHERE uid = ?
           UNION ALL SELECT played_at FROM tracking_plays WHERE uid = ?)`
  ).get(Date.now() - 7 * 86400000, uid, uid, uid) as {
    totalPlays: number; weekPlays: number; lastActive: number | null
  };
}

// ---- 自定义关卡 ----

export function customLevelConfig(database: DatabaseSync, customId: string): { id: string; config: string; name: string } | null {
  const row = database
    .prepare("SELECT id, config, name FROM custom_levels WHERE id = ?")
    .get(customId) as { id: string; config: string; name: string } | undefined;
  return row ?? null;
}

/** 首次分享或通关时注册关卡（内容寻址，幂等）。 */
export function registerCustomLevel(
  database: DatabaseSync,
  customId: string,
  configJson: string,
  uid: string,
  createdAt: number
): void {
  database
    .prepare("INSERT OR IGNORE INTO custom_levels (id, config, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(customId, configJson, "", uid, createdAt);
}

export function customBestForUser(
  database: DatabaseSync,
  uid: string,
  customId: string
): { bestMs: number | null; plays: number } {
  const row = database
    .prepare("SELECT best_ms AS bestMs, plays FROM custom_bests WHERE uid = ? AND custom_id = ?")
    .get(uid, customId) as { bestMs: number | null; plays: number } | undefined;
  return row ?? { bestMs: null, plays: 0 };
}

export function customFastest(database: DatabaseSync, customId: string): number | null {
  const row = database
    .prepare("SELECT MIN(best_ms) AS bestMs FROM custom_bests WHERE custom_id = ?")
    .get(customId) as { bestMs: number | null };
  return row.bestMs;
}

export function customLevelLeaderboard(database: DatabaseSync, customId: string): Array<Record<string, unknown>> {
  return database
    .prepare(
      `SELECT u.uid, u.username,
              RANK() OVER (ORDER BY b.best_ms) AS rank,
              b.best_ms AS bestMs,
              b.plays,
              b.updated_at AS updatedAt
       FROM custom_bests b
       JOIN users u ON u.uid = b.uid
       WHERE b.custom_id = ?
       ORDER BY b.best_ms ASC, u.uid
       LIMIT 50`
    )
    .all(customId) as Array<Record<string, unknown>>;
}

/** 家庭内已有成绩的自定义关列表（排行榜自定义模式的关卡源）。 */
export function familyCustomLevels(database: DatabaseSync): Array<Record<string, unknown>> {
  return database
    .prepare(
      `SELECT l.id, l.name, l.config,
              COUNT(b.uid) AS players,
              MIN(b.best_ms) AS fastestMs,
              MAX(b.updated_at) AS lastPlayedAt
       FROM custom_levels l
       JOIN custom_bests b ON b.custom_id = l.id
       GROUP BY l.id, l.name, l.config
       ORDER BY lastPlayedAt DESC
       LIMIT 200`
    )
    .all() as Array<Record<string, unknown>>;
}

export function recordCustomCompletion(  db: DatabaseSync,
  uid: string,
  play: { customId: string; ms: number; errors: number; seed: number | null; playedAt: number; submissionId: string | null },
  level: { configJson: string }
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    registerCustomLevel(db, play.customId, level.configJson, uid, play.playedAt);
    const previous = customBestForUser(db, uid, play.customId);
    const isNewBest = previous.bestMs === null || play.ms < previous.bestMs;
    const insert = db.prepare(
      `INSERT INTO custom_plays (uid, custom_id, ms, errors, seed, played_at, submission_id, was_new_best)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid, submission_id) DO NOTHING`
    ).run(uid, play.customId, play.ms, play.errors, play.seed, play.playedAt, play.submissionId, Number(isNewBest));
    let newBest = isNewBest;
    if (insert.changes) {
      db.prepare(
        `INSERT INTO custom_bests (uid, custom_id, best_ms, plays, updated_at) VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(uid, custom_id) DO UPDATE SET best_ms = MIN(best_ms, excluded.best_ms),
         plays = plays + 1, updated_at = MAX(updated_at, excluded.updated_at)`
      ).run(uid, play.customId, play.ms, play.playedAt);
    } else {
      const original = db.prepare(
        "SELECT was_new_best FROM custom_plays WHERE uid = ? AND submission_id = ? AND custom_id = ? AND ms = ? AND errors = ? AND seed IS ?"
      ).get(uid, play.submissionId, play.customId, play.ms, play.errors, play.seed) as { was_new_best: number } | undefined;
      if (!original) {
        db.exec("ROLLBACK");
        return null;
      }
      newBest = Boolean(original.was_new_best) && previous.bestMs === play.ms;
    }
    const levelBest = customFastest(db, play.customId)!;
    db.exec("COMMIT");
    return {
      best: Math.min(previous.bestMs ?? play.ms, play.ms),
      isNewBest: newBest,
      plays: previous.plays + Number(insert.changes),
      levelBest,
      isLevelBest: play.ms === levelBest
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// ---- 追踪关卡 ----

export function trackingBestForUser(
  database: DatabaseSync,
  uid: string,
  level: number
): { bestMs: number | null; plays: number } {
  const row = database
    .prepare("SELECT best_ms AS bestMs, plays FROM tracking_bests WHERE uid = ? AND level = ?")
    .get(uid, level) as { bestMs: number | null; plays: number } | undefined;
  return row ?? { bestMs: null, plays: 0 };
}

export function trackingFastest(database: DatabaseSync, level: number): number | null {
  const row = database
    .prepare("SELECT MIN(best_ms) AS bestMs FROM tracking_bests WHERE level = ?")
    .get(level) as { bestMs: number | null };
  return row.bestMs;
}

export function trackingLevelLeaderboard(database: DatabaseSync, level: number): Array<Record<string, unknown>> {
  return database
    .prepare(
      `SELECT u.uid, u.username,
              RANK() OVER (ORDER BY b.best_ms) AS rank,
              b.best_ms AS bestMs,
              b.plays,
              b.updated_at AS updatedAt
       FROM tracking_bests b
       JOIN users u ON u.uid = b.uid
       WHERE b.level = ?
       ORDER BY b.best_ms ASC, u.uid
       LIMIT 50`
    )
    .all(level) as Array<Record<string, unknown>>;
}

/** 追踪关家庭榜概览：每关参与人数与最快成绩。 */
export function trackingLevelsOverview(database: DatabaseSync): Array<Record<string, unknown>> {
  return database
    .prepare(
      `SELECT b.level,
              COUNT(b.uid) AS players,
              MIN(b.best_ms) AS fastestMs,
              MAX(b.updated_at) AS lastPlayedAt
       FROM tracking_bests b
       GROUP BY b.level
       ORDER BY b.level ASC
       LIMIT 500`
    )
    .all() as Array<Record<string, unknown>>;
}

export function recordTrackingCompletion(
  db: DatabaseSync,
  uid: string,
  play: { level: number; ms: number; errors: number; seed: number | null; playedAt: number; submissionId: string | null }
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = trackingBestForUser(db, uid, play.level);
    const isNewBest = previous.bestMs === null || play.ms < previous.bestMs;
    const insert = db.prepare(
      `INSERT INTO tracking_plays (uid, level, ms, errors, seed, played_at, submission_id, was_new_best)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid, submission_id) DO NOTHING`
    ).run(uid, play.level, play.ms, play.errors, play.seed, play.playedAt, play.submissionId, Number(isNewBest));
    let newBest = isNewBest;
    if (insert.changes) {
      db.prepare(
        `INSERT INTO tracking_bests (uid, level, best_ms, plays, updated_at) VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(uid, level) DO UPDATE SET best_ms = MIN(best_ms, excluded.best_ms),
         plays = plays + 1, updated_at = MAX(updated_at, excluded.updated_at)`
      ).run(uid, play.level, play.ms, play.playedAt);
    } else {
      const original = db.prepare(
        "SELECT was_new_best FROM tracking_plays WHERE uid = ? AND submission_id = ? AND level = ? AND ms = ? AND errors = ? AND seed IS ?"
      ).get(uid, play.submissionId, play.level, play.ms, play.errors, play.seed) as { was_new_best: number } | undefined;
      if (!original) {
        db.exec("ROLLBACK");
        return null;
      }
      newBest = Boolean(original.was_new_best) && previous.bestMs === play.ms;
    }
    const levelBest = trackingFastest(db, play.level)!;
    db.exec("COMMIT");
    return {
      best: Math.min(previous.bestMs ?? play.ms, play.ms),
      isNewBest: newBest,
      plays: previous.plays + Number(insert.changes),
      levelBest,
      isLevelBest: play.ms === levelBest
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
