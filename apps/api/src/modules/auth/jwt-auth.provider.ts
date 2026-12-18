import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { AppUser } from './app-user.js';
import { UsersRepository } from './users.repository.js';

/** Bearer access tokens. The user is reloaded on every request, so disabling a user takes effect at once. */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AppUser> {
  constructor(
    private readonly users: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  protected validate({ sub }: JwtClaims): Promise<AppUser | null> | null {
    return sub ? this.users.findActiveById(sub) : null;
  }
}
