import { defineEventHandler, getQuery } from "h3";
import { ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb } from "../../services/db";
import {
  customBestForUser,
  customLevelLeaderboard,
  mergedBestForLevel,
  mergedLevelLeaderboard,
  mergedOverallLeaderboard,
  trackingBestForUser,
  trackingLevelLeaderboard,
  trackingLevelsOverview
} from "../../services/scores";

/**
 * 家庭排行榜：
 * - 默认返回总榜（按通关数排序，通关数相同比平均速度）
 * - ?level=N 返回该关的单关排行（按最好成绩排序）
 * - ?custom=<id> 返回某自定义关的排行（按最好成绩排序）
 */
export default defineEventHandler((event) => {
  const identity = getIdentity(event);
  const query = getQuery(event);
  const db = getDb();

  if (typeof query.custom === "string" && query.custom) {
    const rows = customLevelLeaderboard(db, query.custom);
    return ok({
      scope: "custom", custom: query.custom,
      viewerUid: identity.uid,
      personalBestMs: customBestForUser(db, identity.uid, query.custom).bestMs,
      entries: withViewer(rows, identity.uid)
    });
  }

  if (query.tracking !== undefined) {
    const level = Number(query.tracking);
    if (!Number.isInteger(level) || level < 1 || level > 500) {
      return ok({ scope: "tracking", levels: trackingLevelsOverview(db) });
    }
    const rows = trackingLevelLeaderboard(db, level);
    return ok({
      scope: "tracking-level", level,
      viewerUid: identity.uid,
      personalBestMs: trackingBestForUser(db, identity.uid, level).bestMs,
      entries: withViewer(rows, identity.uid)
    });
  }

  if (query.level !== undefined) {
    const level = Number(query.level);
    const rows = mergedLevelLeaderboard(db, level);
    return ok({
      scope: "level", level,
      viewerUid: identity.uid,
      personalBestMs: mergedBestForLevel(db, identity.uid, level).bestMs,
      entries: withViewer(rows, identity.uid)
    });
  }

  const rows = mergedOverallLeaderboard(db);

  return ok({ scope: "overall", entries: withViewer(rows, identity.uid) });
});

function withViewer(rows: Array<Record<string, unknown>>, currentUid: string) {
  return rows.map((row) => ({
    ...row,
    isMe: row.uid === currentUid
  }));
}
