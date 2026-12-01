import templateConfig from "../../../template.config.json" with { type: "json" };

export type AppRuntimeConfig = {
  appName: string;
  appTitle: string;
  accessMode: "gateway" | "port";
  gatewayPrefix: string;
  appPort: number | null;
  logLevel: string;
  logDir: string;
  storageDir: string;
  authMode: "fnos" | "local" | "development";
};

export function getAppConfig(): AppRuntimeConfig {
  const appName = process.env.APP_NAME || templateConfig.appName;
  const socket = process.env.FNOS_SOCKET_PATH;
  let authMode: AppRuntimeConfig["authMode"] = "fnos";
  if (!socket) {
    if (process.env.AUTH_MODE === "local") authMode = "local";
    else if (process.env.NODE_ENV === "development" || (process.env.NODE_ENV !== "production" && process.env.VITE_DEV_SERVER_URL)) authMode = "development";
  }

  return {
    appName,
    appTitle: process.env.APP_TITLE || templateConfig.appTitle,
    accessMode: socket ? "gateway" : "port",
    gatewayPrefix: process.env.GATEWAY_PREFIX || templateConfig.gatewayPrefix,
    appPort: socket
      ? null
      : Number(process.env.NITRO_PORT || process.env.PORT || templateConfig.localDevPort),
    logLevel: process.env.LOG_LEVEL || templateConfig.logLevel,
    logDir: process.env.LOG_DIR || `/var/apps/${appName}/var/log`,
    storageDir: process.env.STORAGE_DIR || `/var/apps/${appName}/var/data`,
    authMode
  };
}
