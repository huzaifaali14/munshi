import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string | null;
}

const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split(".")[1];
  if (!part) throw new Error("malformed id_token");
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

/**
 * The id_token is received directly from Google's token endpoint over TLS, so signature
 * verification is not required (OIDC Core 3.1.3.7); issuer, audience and expiry still are.
 */
export function identityFromClaims(
  claims: Record<string, unknown>,
  opts: { clientId: string; nowSeconds?: number },
): GoogleIdentity {
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) throw new Error("bad issuer");
  if (claims.aud !== opts.clientId) throw new Error("bad audience");
  if (typeof claims.exp !== "number" || claims.exp <= now) throw new Error("id_token expired");
  if (typeof claims.sub !== "string" || !claims.sub) throw new Error("missing subject");
  if (typeof claims.email !== "string" || !claims.email) throw new Error("missing email");
  if (claims.email_verified !== true) throw new Error("email not verified");
  return {
    sub: claims.sub,
    email: claims.email.toLowerCase(),
    name: typeof claims.name === "string" ? claims.name : null,
  };
}
