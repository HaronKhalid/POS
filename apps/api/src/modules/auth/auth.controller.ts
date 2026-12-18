import { Body, Controller, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute, SignedIn } from '../../access/access.decorators.js';
import type { AppUser } from './app-user.js';
import {
  loginSchema,
  pinLoginSchema,
  refreshSchema,
  registerSchema,
  type LoginInput,
  type PinLoginInput,
  type RegisterInput,
} from './auth.schemas.js';
import { AuthService } from './auth.service.js';

/** Sign-in routes: 10 requests per minute per IP. */
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @PublicRoute()
  @Throttle(AUTH_THROTTLE)
  register(@Body({ schema: registerSchema }) body: RegisterInput) {
    return this.auth.register(body);
  }

  @Post('login')
  @HttpCode(200)
  @PublicRoute()
  @Throttle(AUTH_THROTTLE)
  login(@Body({ schema: loginSchema }) body: LoginInput) {
    return this.auth.login(body);
  }

  @Post('pin-login')
  @HttpCode(200)
  @PublicRoute()
  @Throttle(AUTH_THROTTLE)
  pinLogin(
    @Headers('x-device-key') deviceKey: string | undefined,
    @Body({ schema: pinLoginSchema }) body: PinLoginInput,
  ) {
    return this.auth.pinLogin(deviceKey, body);
  }

  @Post('refresh')
  @HttpCode(200)
  @PublicRoute()
  @Throttle(AUTH_THROTTLE)
  refresh(@Body({ schema: refreshSchema }) body: { refreshToken: string }) {
    return this.auth.refresh(body.refreshToken);
  }

  /** Revokes the refresh token's family. Same answer for unknown tokens. */
  @Post('logout')
  @HttpCode(204)
  @PublicRoute()
  async logout(
    @Body({ schema: refreshSchema }) body: { refreshToken: string },
  ) {
    await this.auth.logout(body.refreshToken);
  }

  @Get('me')
  @SignedIn()
  me(@CurrentUser() user: AppUser) {
    return this.auth.me(user);
  }
}
