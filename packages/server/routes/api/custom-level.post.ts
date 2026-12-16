import { defineEventHandler, readBody, setResponseStatus } from "h3";
import { fail, ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb } from "../../services/db";
import { customId, validateCustomConfig, type CustomLevelConfig } from "../../../shared/levels";

type ShareBody = { id?: string; config?: CustomLevelConfig };

/** 分享注册：未玩过的自定义关也可先注册，名称不落库（不暴露本机别名）。 */
export default defineEventHandler(async (event) => {
  const body = (await readBody(event)) as ShareBody;
  const config = body.config;
  if (typeof body.id !== "string" || typeof config !== "object" || config === null) {
    setResponseStatus(event, 422);
    return fail("自定义关卡配置无效");
  }
  if (customId(config) !== body.id) {
    setResponseStatus(event, 422);
    return fail("自定义关卡配置与编号不一致");
  }
  const invalid = validateCustomConfig(config);
  if (invalid) {
    setResponseStatus(event, 422);
    return fail(invalid);
  }
  const identity = getIdentity(event);
  // 别名只属于创建者本机，注册与分享都不保存、不下发 name 字段。
  const { name: _ignored, ...cleanConfig } = config;
  getDb()
    .prepare("INSERT OR IGNORE INTO custom_levels (id, config, name, created_by, created_at) VALUES (?, ?, '', ?, ?)")
    .run(body.id, JSON.stringify(cleanConfig), identity.uid, Date.now());
  return ok({ id: body.id });
});
