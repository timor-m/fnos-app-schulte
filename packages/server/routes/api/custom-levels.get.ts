import { defineEventHandler } from "h3";
import { ok } from "../../utils/api-response";
import { getDb } from "../../services/db";
import { familyCustomLevels } from "../../services/scores";

/**
 * 家庭内已有成绩的自定义关列表（按最近活跃排序）。
 * 客户端用本地关卡库覆盖显示名：服务器名单仅作分享落地的兜底。
 */
export default defineEventHandler(() => {
  // config 在 SQLite 里是 TEXT，必须反序列化后再下发，否则前端构建棋盘会抛错。
  const levels = familyCustomLevels(getDb()).map((row) => ({
    ...row,
    config: typeof row.config === "string" ? JSON.parse(row.config) : row.config
  }));
  return ok({ levels });
});
