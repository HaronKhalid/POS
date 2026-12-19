import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../db/database.js';
import { branches, devices, organizations } from '../../db/schema.js';
import type { AppUser } from './app-user.js';
import { UsersRepository } from './users.repository.js';

/**
 * Bearer access tokens. The user is reloaded on every request, so disabling a user takes effect at once.
 * A PIN-session token (claim `dev`) is also bound to its device: once the device is revoked (lost or
 * stolen phone) the token is refused, instead of working until it expires (security finding SEC-03).
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AppUser> {
  constructor(
    private readonly users: UsersRepository,
    @InjectDrizzle() private readonly db: Database,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  protected async validate(claims: JwtClaims): Promise<AppUser | null> {
    if (!claims.sub) return null;
    const user = await this.users.findActiveById(claims.sub);
    if (!user || claims.dev === undefined) return user;
    if (typeof claims.dev !== 'string') return null;

    const [device] = await this.db
      .select({
        deviceId: devices.id,
        organizationId: devices.organizationId,
        branchId: devices.branchId,
      })
      .from(devices)
      .innerJoin(branches, eq(branches.id, devices.branchId))
      .innerJoin(organizations, eq(organizations.id, devices.organizationId))
      .where(
        and(
          eq(devices.id, claims.dev),
          isNull(devices.revokedAt),
          eq(branches.status, 'active'),
          eq(organizations.status, 'active'),
        ),
      );
    return device ? { ...user, pinDevice: device } : null;
  }
}
