import { defineEventHandler, readBody, setResponseStatus } from "h3";
import { getIdentity } from "../../utils/identity";
import { fail, ok } from "../../utils/api-response";
import { getDb, upsertUser } from "../../services/db";
import { registerCustomLevel } from "../../services/scores";
import { customId, sharedConfigJson, validateCustomConfig, type CustomLevelConfig } from "../../../shared/levels";

// 分享只登记布局，不创建虚假成绩，也不上传本机别名。
export default defineEventHandler(async (event) => {
  const { uid, username } = getIdentity(event);
  const body = await readBody<{ id: string; config: CustomLevelConfig }>(event);
  const config = body?.config;
  if (!config || validateCustomConfig(config) || customId(config) !== body.id) {
    setResponseStatus(event, 422);
    return fail("关卡配置无效，请检查后重试");
  }
  upsertUser(uid, username);
  registerCustomLevel(getDb(), body.id, sharedConfigJson(config), uid, Date.now());
  return ok({ id: body.id });
});
