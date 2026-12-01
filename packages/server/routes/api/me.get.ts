import { defineEventHandler } from "h3";
import { ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb, upsertUser } from "../../services/db";
import { mergedRecordsForUser, recentPlays } from "../../services/scores";
import { LEVEL_BANDS } from "../../../shared/levels";

/** 最近成绩首屏条数：与 me-plays.get.ts 的分页大小保持一致 */
const RECENT_PLAYS_PAGE_SIZE = 15;

export default defineEventHandler((event) => {
  const identity = getIdentity(event);
  upsertUser(identity.uid, identity.username);
  const db = getDb();

  const records = mergedRecordsForUser(db, identity.uid);

  const totalBestMs = records.reduce((sum, record) => sum + record.bestMs, 0);
  const totalPlays = records.reduce((sum, record) => sum + record.plays, 0);

  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const weekly = db
    .prepare("SELECT COUNT(*) AS count FROM plays WHERE uid = ? AND played_at >= ?")
    .get(identity.uid, weekAgo) as { count: number };

  const completedLevels = new Set(records.map((r) => r.level));
  const bands = LEVEL_BANDS.map((band) => {
    let done = 0;
    for (let lv = band.from; lv <= band.to; lv += 1) {
      if (completedLevels.has(lv)) done += 1;
    }
    return { ...band, done, total: band.to - band.from + 1 };
  });

  const recent = recentPlays(db, identity.uid, RECENT_PLAYS_PAGE_SIZE);

  return ok({
    user: identity,
    summary: {
      completed: records.length,
      totalPlays,
      totalBestMs,
      avgBestMs: records.length > 0 ? Math.round(totalBestMs / records.length) : 0,
      weekPlays: weekly.count
    },
    records,
    bands,
    recentPlays: recent.plays,
    playsCursor: recent.nextCursor
  });
});
