import { BadRequestException, Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import type { AuthUser } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { env } from "../../config/env";
import { seedDefaultCategories } from "../finance/default-categories";
import {
  decodeJwtPayload,
  hashToken,
  identityFromClaims,
  pkceChallenge,
  randomToken,
  safeEqual,
} from "./auth.util";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export interface OAuthCookie {
  state: string;
  verifier: string;
}

@Injectable()
export class AuthService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  private googleConfig() {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      throw new ServiceUnavailableException("Google sign-in is not configured");
    }
    return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  }

  startGoogleLogin(): { url: string; cookie: OAuthCookie } {
    const { clientId } = this.googleConfig();
    const cookie: OAuthCookie = { state: randomToken(16), verifier: randomToken(32) };
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      response_type: "code",
      scope: "openid email profile",
      state: cookie.state,
      code_challenge: pkceChallenge(cookie.verifier),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    return { url: `${GOOGLE_AUTH_URL}?${params}`, cookie };
  }

  async completeGoogleLogin(
    code: string,
    state: string,
    cookie: OAuthCookie | undefined,
    userAgent: string | undefined,
  ): Promise<{ token: string; user: AuthUser }> {
    const { clientId, clientSecret } = this.googleConfig();
    if (!cookie || !safeEqual(state, cookie.state)) throw new BadRequestException("Invalid OAuth state");

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        grant_type: "authorization_code",
        code_verifier: cookie.verifier,
      }),
    });
    if (!res.ok) throw new UnauthorizedException("Google rejected the sign-in");
    const body = (await res.json()) as { id_token?: string };
    if (!body.id_token) throw new UnauthorizedException("Google returned no identity");

    let identity;
    try {
      identity = identityFromClaims(decodeJwtPayload(body.id_token), { clientId });
    } catch {
      throw new UnauthorizedException("Invalid Google identity");
    }

    const user = await this.upsertUser(identity.sub, identity.email, identity.name);
    const token = await this.createSession(user.id, userAgent);
    await this.audit(user.id, "auth.login");
    return { token, user };
  }

  private async upsertUser(sub: string, email: string, name: string | null): Promise<AuthUser> {
    const { rows } = await this.pool.query<AuthUser & { created: boolean }>(
      `INSERT INTO users (google_sub, email, name) VALUES ($1, $2, $3)
       ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, updated_at = now()
       WHERE users.deleted_at IS NULL
       RETURNING id, email, name, timezone, default_currency, (xmax = 0) AS created`,
      [sub, email, name],
    );
    if (!rows[0]) throw new UnauthorizedException("Account is deleted");
    const { created, ...user } = rows[0];
    if (created) await seedDefaultCategories(this.pool, user.id);
    return user;
  }

  async createSession(userId: string, userAgent: string | undefined): Promise<string> {
    const token = randomToken(32);
    await this.pool.query(
      `INSERT INTO auth_sessions (user_id, token_hash, user_agent, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
      [userId, hashToken(token), userAgent?.slice(0, 255) ?? null, env.SESSION_TTL_DAYS],
    );
    return token;
  }

  async findUserBySession(token: string): Promise<AuthUser | null> {
    const { rows } = await this.pool.query<AuthUser>(
      `SELECT u.id, u.email, u.name, u.timezone, u.default_currency
         FROM auth_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.deleted_at IS NULL`,
      [hashToken(token)],
    );
    return rows[0] ?? null;
  }

  async revokeSession(userId: string, token: string): Promise<void> {
    await this.pool.query(
      "UPDATE auth_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
      [hashToken(token)],
    );
    await this.audit(userId, "auth.logout");
  }

  async revokeAllSessions(userId: string): Promise<void> {
    await this.pool.query("UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    await this.audit(userId, "auth.logout_all");
  }

  private async audit(userId: string, action: string): Promise<void> {
    await this.pool.query(
      "INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', $2, 'user', $1)",
      [userId, action],
    );
  }
}
