import { defineEventHandler, getQuery, setResponseStatus } from "h3";
import { fail, ok } from "../../utils/api-response";
import { getDb } from "../../services/db";
import { customLevelConfig } from "../../services/scores";

/** 按 ID 取自定义关卡配置（分享链接落库用）。 */
export default defineEventHandler((event) => {
  const query = getQuery(event);
  const id = typeof query.id === "string" ? query.id : "";
  const row = id ? customLevelConfig(getDb(), id) : null;
  if (!row) {
    setResponseStatus(event, 404);
    return fail("自定义关卡不存在");
  }
  const config = JSON.parse(row.config);
  delete config.name;
  return ok({ id: row.id, name: "", config });
});
