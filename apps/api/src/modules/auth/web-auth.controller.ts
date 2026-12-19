import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { PublicRoute } from '../../access/access.decorators.js';
import type { Env } from '../../config/env.js';
import { loginSchema, type LoginInput } from './auth.schemas.js';
import { AuthService } from './auth.service.js';
import {
  clearRefreshCookie,
  durationMs,
  readCookie,
  setRefreshCookie,
  WEB_CSRF_HEADER_VALUE,
  WEB_REFRESH_COOKIE,
} from './web-session.js';

const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

/**
 * Browser sessions for the owner web app (M4 contract §2). The refresh token lives only in an
 * HttpOnly, SameSite=Strict cookie scoped to these routes; the access token is returned in the body
 * and must be kept in memory (never localStorage). Refresh needs `X-Requested-With: dtpos-web`,
 * which a cross-site form or image cannot send, and CORS only lets allow-listed origins read answers.
 */
@Controller('auth/web')
@PublicRoute()
export class WebAuthController {
  private readonly secure: boolean;
  private readonly maxAgeMs: number;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService<Env, true>,
  ) {
    this.secure = config.get('NODE_ENV', { infer: true }) !== 'development';
    this.maxAgeMs = durationMs(
      config.get('REFRESH_TOKEN_TTL', { infer: true }),
    );
  }

  @Post('login')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  async login(
    @Body({ schema: loginSchema }) body: LoginInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.auth.login(body);
    setRefreshCookie(res, tokens.refreshToken, this.maxAgeMs, this.secure);
    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  async refresh(
    @Headers('x-requested-with') requestedWith: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (requestedWith !== WEB_CSRF_HEADER_VALUE)
      throw new ForbiddenException(
        `Missing header X-Requested-With: ${WEB_CSRF_HEADER_VALUE}`,
      );
    const token = readCookie(req, WEB_REFRESH_COOKIE);
    if (!token || token.length > 512) {
      clearRefreshCookie(res, this.secure);
      throw new UnauthorizedException('Not signed in');
    }
    try {
      const tokens = await this.auth.refresh(token);
      setRefreshCookie(res, tokens.refreshToken, this.maxAgeMs, this.secure);
      return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
    } catch (error) {
      clearRefreshCookie(res, this.secure);
      throw error;
    }
  }

  /** Revokes the session's refresh-token family and clears the cookie. Always 204. */
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readCookie(req, WEB_REFRESH_COOKIE);
    if (token && token.length <= 512) await this.auth.logout(token);
    clearRefreshCookie(res, this.secure);
  }
}
