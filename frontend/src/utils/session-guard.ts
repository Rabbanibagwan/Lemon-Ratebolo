/**
 * Local consistency checks for a cached session. The server still authorizes every request;
 * these checks only decide whether a cached session may be shown before /auth/me answers.
 */

export type TokenClaims = { sub: string; shop_id: string; role: string; exp: number };

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64Url(input: string): string {
  const s = input.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  let bits = 0;
  let value = 0;
  let out = "";
  for (const ch of s) {
    const idx = B64.indexOf(ch);
    if (idx < 0) throw new Error("bad token");
    value = (value << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
      value &= (1 << bits) - 1;
    }
  }
  return out;
}

export function readTokenClaims(token: string): TokenClaims | null {
  try {
    const parts = (token || "").split(".");
    if (parts.length !== 3) return null;
    const c = JSON.parse(decodeBase64Url(parts[1]));
    if (!c || typeof c.sub !== "string" || typeof c.shop_id !== "string" || typeof c.role !== "string") return null;
    if (typeof c.exp !== "number") return null;
    return { sub: c.sub, shop_id: c.shop_id, role: c.role, exp: c.exp };
  } catch {
    return null;
  }
}

export function isTokenExpired(claims: TokenClaims, nowMs: number = Date.now()): boolean {
  return claims.exp * 1000 <= nowMs;
}

/** True only when the cached session describes the same user, shop and role as the stored token. */
export function cachedSessionMatchesToken(
  cached: { id?: string; shop_id?: string; role?: string } | null | undefined,
  claims: TokenClaims,
): boolean {
  if (!cached) return false;
  if (cached.shop_id !== claims.shop_id || cached.role !== claims.role) return false;
  // Older cached sessions stored shop_id as id.
  return cached.id === claims.sub || cached.id === claims.shop_id;
}
