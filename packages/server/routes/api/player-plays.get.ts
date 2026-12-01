import { defineEventHandler, getQuery, setResponseStatus } from "h3";
import { fail, ok } from "../../utils/api-response";
import { getDb } from "../../services/db";

import { recentPlays } from "../../services/scores";

const DEFAULT_PAGE_SIZE = 15;
const MAX_PAGE_SIZE = 50;

export default defineEventHandler((event) => {
  const query = getQuery(event);
  const uid = typeof query.uid === "string" ? query.uid.trim() : "";
  const cursor = Number(query.cursor);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.limit) || DEFAULT_PAGE_SIZE));

  if (!uid || uid.length > 128) {
    setResponseStatus(event, 400);
    return fail("无效的玩家");
  }
  if (!Number.isInteger(cursor) || cursor < 1) {
    setResponseStatus(event, 400);
    return fail("无效的游标");
  }

  const db = getDb();
  const user = db.prepare("SELECT 1 FROM users WHERE uid = ?").get(uid);
  if (!user) {
    setResponseStatus(event, 404);
    return fail("玩家不存在");
  }

  return ok(recentPlays(db, uid, limit, cursor));
});
