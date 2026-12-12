import { defineEventHandler, getQuery, setResponseStatus } from "h3";
import { fail, ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb } from "../../services/db";
import { mergedOverallRankForUser, mergedRecordsForUser, recentPlays } from "../../services/scores";
import { LEVEL_BANDS } from "../../../shared/levels";

const RECENT_PLAYS_PAGE_SIZE = 15;

export default defineEventHandler((event) => {
  const query = getQuery(event);
  const uid = typeof query.uid === "string" ? query.uid.trim() : "";
  if (!uid || uid.length > 128) {
    setResponseStatus(event, 400);
    return fail("无效的玩家");
  }

  const db = getDb();
  const user = db
    .prepare("SELECT uid, username FROM users WHERE uid = ?")
    .get(uid) as { uid: string; username: string } | undefined;
  if (!user) {
    setResponseStatus(event, 404);
    return fail("玩家不存在");
  }

  const identity = getIdentity(event);
  const records = mergedRecordsForUser(db, uid);
  const totalBestMs = records.reduce((sum, record) => sum + record.bestMs, 0);
  const totalPlays = records.reduce((sum, record) => sum + record.plays, 0);
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const activity = db
    .prepare(
      `SELECT COUNT(CASE WHEN played_at >= ? THEN 1 END) AS weekPlays,
              MAX(played_at) AS lastActive
       FROM (SELECT played_at FROM plays WHERE uid = ? UNION ALL SELECT played_at FROM custom_plays WHERE uid = ?)`
    )
    .get(weekAgo, uid, uid) as { weekPlays: number; lastActive: number | null };

  const completedLevels = new Set(records.map((record) => record.level));
  const bands = LEVEL_BANDS.map((band) => {
    let done = 0;
    for (let level = band.from; level <= band.to; level += 1) {
      if (completedLevels.has(level)) done += 1;
    }
    return { ...band, done, total: band.to - band.from + 1 };
  });

  const recent = recentPlays(db, uid, RECENT_PLAYS_PAGE_SIZE);

  return ok({
    user: {
      ...user,
      isMe: user.uid === identity.uid
    },
    summary: {
      rank: mergedOverallRankForUser(db, uid),
      completed: records.length,
      totalPlays,
      avgBestMs: records.length > 0 ? Math.round(totalBestMs / records.length) : 0,
      weekPlays: activity.weekPlays,
      fastestCount: records.filter((record) => record.isFastest).length,
      lastActive: activity.lastActive
    },
    records,
    bands,
    recentPlays: recent.plays,
    playsCursor: recent.nextCursor
  });
});
