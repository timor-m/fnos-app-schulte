import { defineEventHandler, readBody, setResponseStatus } from "h3";
import { fail, ok } from "../../utils/api-response";
import { getIdentity } from "../../utils/identity";
import { getDb, upsertUser } from "../../services/db";
import { recordCompletion } from "../../services/scores";
import { CURRENT_RULESET, isValidLevel, isValidScoreTime } from "../../../shared/levels";

type SubmitBody = {
  uid?: string;
  submissionId?: string;
  playedAt?: number;
  level?: number;
  ms?: number;
  errors?: number;
  seed?: number | null;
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

  if (!isValidLevel(level) || !isValidScoreTime(ms) ||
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
