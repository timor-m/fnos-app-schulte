import { defineEventHandler, getQuery } from "h3";
import { fail, ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb } from "../../services/db";

import { recentPlays } from "../../services/scores";

const DEFAULT_PAGE_SIZE = 15;
const MAX_PAGE_SIZE = 50;

export default defineEventHandler((event) => {
  const query = getQuery(event);
  const cursor = Number(query.cursor);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.limit) || DEFAULT_PAGE_SIZE));

  // 游标是 (played_at, id) 元组中的记录 id：自定义关与追踪关使用负数 id，必须允许。
  if (!Number.isInteger(cursor)) {
    return fail("无效的游标");
  }

  const identity = getIdentity(event);
  const db = getDb();
  return ok({ uid: identity.uid, ...recentPlays(db, identity.uid, limit, cursor) });
});
