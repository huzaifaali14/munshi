import { BadRequestException, Controller, Get, HttpCode, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { CookieOptions, Request, Response } from "express";
import type { AuthUser } from "@munshi/contracts";
import { env } from "../../config/env";
import { AuthService, OAuthCookie } from "./auth.service";
import { AuthedRequest, CurrentUser, SessionGuard } from "./session.guard";

const OAUTH_COOKIE = "munshi_oauth";
const isProd = env.NODE_ENV === "production";

const baseCookie: CookieOptions = { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" };

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get("google")
  google(@Res() res: Response) {
    const { url, cookie } = this.auth.startGoogleLogin();
    res.cookie(OAUTH_COOKIE, JSON.stringify(cookie), { ...baseCookie, maxAge: 10 * 60 * 1000 });
    res.redirect(url);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get("google/callback")
  async callback(
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Query("error") error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    res.clearCookie(OAUTH_COOKIE, baseCookie);
    if (error) return res.redirect(`${env.WEB_ORIGIN}/?auth_error=${encodeURIComponent(error)}`);
    if (!code || !state) throw new BadRequestException("Missing code or state");

    const { token } = await this.auth.completeGoogleLogin(code, state, parseOAuthCookie(req.cookies?.[OAUTH_COOKIE]), req.headers["user-agent"]);
    res.cookie(env.SESSION_COOKIE_NAME, token, { ...baseCookie, maxAge: env.SESSION_TTL_DAYS * 86_400_000 });
    res.redirect(env.WEB_ORIGIN);
  }

  @Get("me")
  @UseGuards(SessionGuard)
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }

  @Post("logout")
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.revokeSession(req.user.id, req.sessionToken);
    res.clearCookie(env.SESSION_COOKIE_NAME, baseCookie);
  }

  @Post("logout-all")
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async logoutAll(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.revokeAllSessions(req.user.id);
    res.clearCookie(env.SESSION_COOKIE_NAME, baseCookie);
  }
}

function parseOAuthCookie(raw: unknown): OAuthCookie | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<OAuthCookie>;
    return typeof parsed.state === "string" && typeof parsed.verifier === "string"
      ? { state: parsed.state, verifier: parsed.verifier }
      : undefined;
  } catch {
    return undefined;
  }
}
