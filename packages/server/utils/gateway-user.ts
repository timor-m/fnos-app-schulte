import { getHeader, type H3Event } from "h3";

export type GatewayUser = {
  authenticated: boolean;
  uid: string | null;
  username: string | null;
  isAdmin: boolean;
};

/**
 * fnOS 网关注入的 x-trim-username 是账号名的原始 UTF-8 字节，
 * 而 Node.js 按 latin1 解码头值，中文会变乱码。把字节转回 UTF-8。
 * 纯 ASCII 或不是有效 UTF-8 时返回原值。
 */
export function decodeGatewayHeaderValue(value: string): string {
  if (!/[-ÿ]/.test(value)) return value;
  const decoded = Buffer.from(value, "latin1").toString("utf8");
  return decoded.includes("�") ? value : decoded;
}

export function getGatewayUser(event: H3Event): GatewayUser {
  // These headers are trusted only when the process is reachable through the fnOS Unix socket.
  if (!process.env.FNOS_SOCKET_PATH) {
    return {
      authenticated: false,
      uid: null,
      username: null,
      isAdmin: false
    };
  }

  const uid = getHeader(event, "x-trim-userid") || null;
  const rawUsername = getHeader(event, "x-trim-username");
  const username = typeof rawUsername === "string" ? decodeGatewayHeaderValue(rawUsername) : null;

  return {
    authenticated: Boolean(uid),
    uid,
    username,
    isAdmin: getHeader(event, "x-trim-isadmin") === "true"
  };
}
