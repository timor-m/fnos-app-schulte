import { defineEventHandler } from "h3";
import { ok } from "../../utils/api-response";
import { getGatewayUser } from "../../utils/gateway-user";
import { getIdentity } from "../../utils/identity";
import { getAppConfig } from "../../utils/runtime-config";
import { bootstrapLocalAdmin, session } from "../../services/auth";

export default defineEventHandler((event) => {
  const { authMode } = getAppConfig();
  if (authMode === "local") {
    bootstrapLocalAdmin();
    return ok({ ...session(event), authMode });
  }
  if (authMode === "development") {
    return ok({ ...getIdentity(event), authenticated: false, isAdmin: false, authMode });
  }
  return ok({ ...getGatewayUser(event), authMode });
});
