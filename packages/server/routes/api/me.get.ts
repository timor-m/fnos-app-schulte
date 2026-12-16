import { defineEventHandler } from "h3";
import { ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb, upsertUser } from "../../services/db";
import { mergedRecordsForUser, recentPlays, playActivity } from "../../services/scores";
import { LEVEL_BANDS } from "../../../shared/levels";

/** 最近成绩首屏条数：与 me-plays.get.ts 的分页大小保持一致 */
const RECENT_PLAYS_PAGE_SIZE = 15;

export default defineEventHandler((event) => {
  const identity = getIdentity(event);
  upsertUser(identity.uid, identity.username);
  const db = getDb();

  const records = mergedRecordsForUser(db, identity.uid);

  const totalBestMs = records.reduce((sum, record) => sum + record.bestMs, 0);
  const activity = playActivity(db, identity.uid);

  const completedLevels = new Set(records.map((r) => r.level));
  const bands = LEVEL_BANDS.map((band) => {
    let done = 0;
    for (let lv = band.from; lv <= band.to; lv += 1) {
      if (completedLevels.has(lv)) done += 1;
    }
    return { ...band, done, total: band.to - band.from + 1 };
  });

  const recent = recentPlays(db, identity.uid, RECENT_PLAYS_PAGE_SIZE);
  const customCompleted = db.prepare("SELECT COUNT(*) AS count FROM custom_bests WHERE uid = ?").get(identity.uid) as { count: number };
  const trackingCompleted = db.prepare("SELECT COUNT(*) AS count FROM tracking_bests WHERE uid = ?").get(identity.uid) as { count: number };
  const recentClassic = recent.plays.find((play) => !play.customId)?.level ?? null;
  const customRecords = db.prepare("SELECT custom_id AS id, best_ms AS bestMs, plays FROM custom_bests WHERE uid = ? ORDER BY updated_at DESC").all(identity.uid);
  const trackingRecords = db.prepare("SELECT level, best_ms AS bestMs, plays FROM tracking_bests WHERE uid = ? ORDER BY level ASC").all(identity.uid);

  return ok({
    user: identity,
    summary: {
      completed: records.length,
      totalPlays: activity.totalPlays,
      totalBestMs,
      avgBestMs: records.length > 0 ? Math.round(totalBestMs / records.length) : 0,
      weekPlays: activity.weekPlays,
      customCompleted: customCompleted.count,
      trackingCompleted: trackingCompleted.count
    },
    records,
    recentClassic: db.prepare("SELECT level, played_at AS playedAt FROM plays WHERE uid=? ORDER BY played_at DESC, id DESC LIMIT 1").get(identity.uid) ?? null,
    trackingRecords: db.prepare("SELECT level, best_ms AS bestMs FROM tracking_bests WHERE uid=?").all(identity.uid),
    customRecords: db.prepare("SELECT custom_id AS id, best_ms AS bestMs FROM custom_bests WHERE uid=?").all(identity.uid),
    bands,
    recentPlays: recent.plays,
    playsCursor: recent.nextCursor
  });
});
