import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import type { AuthUser } from "@munshi/contracts";
import { env } from "../../config/env";
import { AuthService } from "./auth.service";

export interface AuthedRequest extends Request {
  user: AuthUser;
  sessionToken: string;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();

    // Cookie-authenticated mutations must come from the dashboard origin (CSRF defence on top of SameSite=Lax).
    const origin = req.headers.origin;
    if (!SAFE_METHODS.has(req.method) && origin !== undefined && origin !== env.WEB_ORIGIN) {
      throw new ForbiddenException("Cross-origin request rejected");
    }

    const token: unknown = req.cookies?.[env.SESSION_COOKIE_NAME];
    if (typeof token !== "string" || !token) throw new UnauthorizedException();

    const user = await this.auth.findUserBySession(token);
    if (!user) throw new UnauthorizedException();

    req.user = user;
    req.sessionToken = token;
    return true;
  }
}

/** The user_id always comes from the session, never from the request body. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest<AuthedRequest>().user,
);
