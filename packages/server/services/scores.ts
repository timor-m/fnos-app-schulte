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

export function recentPlays(db: DatabaseSync, uid: string, limit: number, cursor?: number) {
  const before = cursor === undefined ? "" : "AND (played_at, id) < (SELECT played_at, id FROM plays WHERE uid = ? AND id = ?)";
  const params = cursor === undefined ? [uid, limit + 1] : [uid, uid, cursor, limit + 1];
  const rows = db.prepare(
    `SELECT id, level, ms, errors, played_at AS playedAt FROM plays
     WHERE uid = ? ${before} ORDER BY played_at DESC, id DESC LIMIT ?`
  ).all(...params) as Array<{ id: number; level: number; ms: number; errors: number; playedAt: number }>;
  const plays = rows.slice(0, limit);
  return { plays, nextCursor: rows.length > limit ? plays[plays.length - 1].id : null };
}
