import { defineEventHandler, readBody, setResponseStatus } from "h3";
import { fail, ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb, upsertUser } from "../../services/db";
import { recordCompletion, recordCustomCompletion, recordTrackingCompletion } from "../../services/scores";
import { isValidTrackingLevel, trackingProfile } from "../../../shared/tracking";
import {
  CURRENT_RULESET,
  customId, sharedConfigJson,
  isValidLevel,
  isValidScoreTime,
  validateCustomConfig,
  type CustomLevelConfig
} from "../../../shared/levels";

/** 限时局成绩宽限：客户端计时结束到请求落库之间允许的最大超出量。 */
const CUSTOM_TIME_GRACE_MS = 2000;

type SubmitBody = {
  uid?: string;
  submissionId?: string;
  playedAt?: number;
  level?: number;
  ms?: number;
  errors?: number;
  seed?: number | null;
  custom?: string;
  config?: CustomLevelConfig;
  tracking?: number;
};

export default defineEventHandler(async (event) => {
  const body = (await readBody(event)) as SubmitBody;
  const level = Number(body.level);
  const ms = Number(body.ms);
  const errors = Number(body.errors ?? 0);
  const seed = body.seed == null ? null : Number(body.seed);
  const now = Date.now();
  const playedAt = Number(body.playedAt ?? now);
  const submissionId = body.submissionId ?? null;

  if (!Number.isFinite(ms) || !isValidScoreTime(ms) ||
      !Number.isFinite(errors) || (seed !== null && !Number.isFinite(seed)) ||
      !Number.isSafeInteger(playedAt) || playedAt < 1 ||
      (submissionId !== null && (typeof submissionId !== "string" || !/^[a-f0-9]{32}$/.test(submissionId)))) {
    setResponseStatus(event, 422);
    return fail("本次成绩超出可记录范围");
  }

  const identity = getIdentity(event);
  if ((submissionId !== null || body.uid !== undefined) && body.uid !== identity.uid) {
    setResponseStatus(event, 409);
    return fail("请使用完成这局训练的账号同步成绩");
  }
  upsertUser(identity.uid, identity.username);

  if (body.tracking !== undefined) {
    const trackingLevel = Number(body.tracking);
    if (!isValidTrackingLevel(trackingLevel)) {
      setResponseStatus(event, 422);
      return fail("追踪关卡超出可记录范围");
    }
    const limit = trackingProfile(trackingLevel).totalLimitMs;
    if (limit !== null && ms > limit) {
      setResponseStatus(event, 422);
      return fail("成绩超出了追踪关卡的总限时");
    }
    const result = recordTrackingCompletion(getDb(), identity.uid, {
      level: trackingLevel, ms: Math.round(ms), errors: Math.max(0, Math.round(errors)), seed,
      submissionId, playedAt: Math.min(playedAt, now)
    });
    if (!result) {
      setResponseStatus(event, 422);
      return fail("提交编号已用于另一条成绩");
    }
    return ok(result);
  }

  if (body.custom !== undefined) {
    const result = submitCustom(identity.uid, body, ms, errors, seed, submissionId, Math.min(playedAt, now));
    if (!result.ok) {
      setResponseStatus(event, result.status);
      return fail(result.message);
    }
    return ok(result.data);
  }

  if (!isValidLevel(level)) {
    setResponseStatus(event, 422);
    return fail("本次成绩超出可记录范围");
  }
  const result = recordCompletion(getDb(), identity.uid, {
    level, ms: Math.round(ms), errors: Math.max(0, Math.round(errors)), seed,
    submissionId, playedAt: Math.min(playedAt, now)
  }, CURRENT_RULESET);
  if (!result) {
    setResponseStatus(event, 422);
    return fail("提交编号已用于另一条成绩");
  }
  return ok(result);
});

function submitCustom(
  uid: string,
  body: SubmitBody,
  ms: number,
  errors: number,
  seed: number | null,
  submissionId: string | null,
  playedAt: number
): { ok: true; data: unknown } | { ok: false; status: number; message: string } {
  const config = body.config;
  if (typeof body.custom !== "string" || !/^c[a-f0-9]{8}$/.test(body.custom) ||
      typeof config !== "object" || config === null) {
    return { ok: false, status: 422, message: "自定义关卡配置无效" };
  }
  const invalid = validateCustomConfig(config);
  if (invalid) return { ok: false, status: 422, message: invalid };
  if (customId(config) !== body.custom) {
    return { ok: false, status: 422, message: "自定义关卡配置与编号不一致" };
  }
  if (config.timeLimitMs !== null && ms > config.timeLimitMs + CUSTOM_TIME_GRACE_MS) {
    return { ok: false, status: 422, message: "成绩超出了本关的限时" };
  }
  const result = recordCustomCompletion(getDb(), uid, {
    customId: body.custom, ms: Math.round(ms), errors: Math.max(0, Math.round(errors)), seed,
    submissionId, playedAt
  }, { configJson: sharedConfigJson(config) });
  if (!result) {
    return { ok: false, status: 422, message: "提交编号已用于另一条成绩" };
  }
  return { ok: true, data: result };
}
