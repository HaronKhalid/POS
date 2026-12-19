import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/database.js';
import { isUniqueViolation } from '../../db/database.js';
import { normalizePhone } from '../../common/phone.js';
import {
  branches,
  membershipBranches,
  memberships,
  organizations,
  rolePermissions,
  roles,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { DeviceKeyService } from '../devices/device-key.service.js';
import type { AppUser } from './app-user.js';
import type {
  LoginInput,
  PinLoginInput,
  RegisterInput,
} from './auth.schemas.js';
import { UsersRepository } from './users.repository.js';

export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly users: UsersRepository,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly deviceKeys: DeviceKeyService,
    private readonly audit: AuditService,
  ) {}

  /** Owner sign-up: user, shop, first branch and owner membership in one transaction. */
  async register(input: RegisterInput) {
    const passwordHash = await this.hasher.hash(input.password);
    let userId: string;
    try {
      userId = await this.db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({
            email: input.email,
            fullName: input.fullName,
            phone: input.phone ?? null,
            passwordHash,
          })
          .returning({ id: users.id });
        const [org] = await tx
          .insert(organizations)
          .values({ name: input.shopName, ownerUserId: user.id })
          .returning({ id: organizations.id });
        await tx.insert(branches).values({
          organizationId: org.id,
          code: 1,
          name: input.branchName ?? 'Main Branch',
        });
        const [ownerRole] = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(and(eq(roles.key, 'owner'), isNull(roles.organizationId)));
        await tx.insert(memberships).values({
          organizationId: org.id,
          userId: user.id,
          roleId: ownerRole.id,
          allBranches: true,
          phone: input.phone ?? null,
        });
        await this.audit.record(
          {
            organizationId: org.id,
            actorUserId: user.id,
            action: 'organization.created',
            entityType: 'organization',
            entityId: org.id,
          },
          tx,
        );
        return user.id;
      });
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_unique')) {
        throw new ConflictException(
          'An account with this email already exists',
        );
      }
      throw error;
    }
    return this.tokens.issue(userId, { method: 'password' });
  }

  /** Same answer and timing for an unknown email and a wrong password. */
  async login(input: LoginInput) {
    const found = await this.users.findCredentials(input.email);
    const valid = await this.hasher.verify(input.password, found?.passwordHash);
    if (!valid || !found?.passwordHash)
      throw new UnauthorizedException('Invalid email or password');
    if (this.hasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(
        found.user.id,
        await this.hasher.hash(input.password),
      );
    }
    return this.tokens.issue(found.user.id, { method: 'password' });
  }

  refresh(refreshToken: string) {
    return this.tokens.refresh(refreshToken);
  }

  async logout(refreshToken: string) {
    await this.tokens.revoke(refreshToken);
  }

  /**
   * Cashier switch on a registered device (ADR-004). The device key proves which shop and branch;
   * the PIN proves which member, found by `membershipId` (tap a name) or by phone (M4 §2).
   * Five wrong PINs lock that member for 15 minutes.
   *
   * By phone, an unknown or malformed phone, a wrong PIN and a member of another branch all get the
   * same 401 after the same single PIN-hash check, so the answer never reveals who works here.
   */
  async pinLogin(deviceKey: string | undefined, input: PinLoginInput) {
    const device = await this.deviceKeys.authenticate(deviceKey);
    const byPhone = 'phone' in input;
    const phone = byPhone ? normalizePhone(input.phone) : null;
    const failure = byPhone ? 'Invalid phone or PIN' : 'Invalid PIN';

    const [member] = await this.db
      .select({
        membershipId: memberships.id,
        userId: memberships.userId,
        pinHash: memberships.pinHash,
        lockedUntil: memberships.pinLockedUntil,
        allBranches: memberships.allBranches,
        branchId: membershipBranches.branchId,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .leftJoin(
        membershipBranches,
        and(
          eq(membershipBranches.membershipId, memberships.id),
          eq(membershipBranches.branchId, device.branchId),
        ),
      )
      .where(
        and(
          'membershipId' in input
            ? eq(memberships.id, input.membershipId)
            : // A malformed phone matches nobody (the dummy hash check below still runs).
              eq(memberships.phone, phone ?? '-'),
          eq(memberships.organizationId, device.organizationId),
          eq(memberships.status, 'active'),
          eq(users.status, 'active'),
        ),
      );

    const eligible =
      !!member?.pinHash &&
      (member.allBranches || member.branchId === device.branchId);
    // By phone, a lock is only revealed to someone who could sign in on this device.
    const showLock = byPhone ? eligible : true;
    if (showLock && member?.lockedUntil && member.lockedUntil > new Date())
      throw this.pinLocked(member.lockedUntil);
    if (!eligible) {
      await this.hasher.verify(input.pin, undefined); // same work as a real check
      throw new UnauthorizedException(failure);
    }

    // Count the attempt BEFORE checking the PIN, in one conditional statement. Counting only after a
    // wrong answer let parallel requests all pass the lock check first: 10 concurrent guesses were
    // all verified although the limit is 5 (security review, finding SEC-04).
    const attempt = await this.reservePinAttempt(member.membershipId);
    if (!attempt) {
      const [now] = await this.db
        .select({ lockedUntil: memberships.pinLockedUntil })
        .from(memberships)
        .where(eq(memberships.id, member.membershipId));
      throw this.pinLocked(now?.lockedUntil ?? new Date());
    }

    const valid = await this.hasher.verify(input.pin, member.pinHash!);
    if (!valid) {
      if (attempt.lockedUntil && attempt.lockedUntil > new Date()) {
        await this.audit.record({
          organizationId: device.organizationId,
          actorUserId: null,
          deviceId: device.deviceId,
          action: 'membership.pin_locked',
          entityType: 'membership',
          entityId: member.membershipId,
        });
      }
      throw new UnauthorizedException(failure);
    }

    await this.db
      .update(memberships)
      .set({ pinFailedAttempts: 0, pinLockedUntil: null })
      .where(eq(memberships.id, member.membershipId));
    return this.tokens.issue(member.userId, {
      method: 'pin',
      claims: { dev: device.deviceId },
    });
  }

  /**
   * Takes one of the member's PIN attempts, or returns null when the PIN is locked. The row lock of
   * the UPDATE serialises concurrent attempts; the attempt that reaches the limit sets the lock, so at
   * most PIN_MAX_ATTEMPTS checks run per lock period. A correct PIN then clears counter and lock.
   */
  private async reservePinAttempt(membershipId: string) {
    const [row] = await this.db
      .update(memberships)
      .set({
        pinFailedAttempts: sql`case when ${memberships.pinFailedAttempts} + 1 >= ${PIN_MAX_ATTEMPTS} then 0 else ${memberships.pinFailedAttempts} + 1 end`,
        pinLockedUntil: sql`case when ${memberships.pinFailedAttempts} + 1 >= ${PIN_MAX_ATTEMPTS} then now() + make_interval(mins => ${PIN_LOCK_MINUTES}) else ${memberships.pinLockedUntil} end`,
      })
      .where(
        and(
          eq(memberships.id, membershipId),
          or(
            isNull(memberships.pinLockedUntil),
            lte(memberships.pinLockedUntil, sql`now()`),
          ),
        ),
      )
      .returning({ lockedUntil: memberships.pinLockedUntil });
    return row ?? null;
  }

  private pinLocked(until: Date) {
    return new HttpException(
      {
        message: 'Too many wrong PINs. Try again later.',
        details: { retryAfter: until.toISOString() },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** The signed-in user and every shop they belong to, with role and permissions. */
  async me(user: AppUser) {
    const rows = await this.db
      .select({
        membershipId: memberships.id,
        organizationId: organizations.id,
        organizationName: organizations.name,
        roleKey: roles.key,
        roleName: roles.name,
        allBranches: memberships.allBranches,
        hasPin: sql<boolean>`${memberships.pinHash} is not null`,
        permissions: sql<
          string[]
        >`coalesce(array_agg(${rolePermissions.permissionKey} order by ${rolePermissions.permissionKey}) filter (where ${rolePermissions.permissionKey} is not null), '{}')`,
        branchIds: sql<
          string[]
        >`coalesce((select array_agg(mb.branch_id) from membership_branches mb where mb.membership_id = ${memberships.id}), '{}')`,
      })
      .from(memberships)
      .innerJoin(
        organizations,
        eq(organizations.id, memberships.organizationId),
      )
      .innerJoin(roles, eq(roles.id, memberships.roleId))
      .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(
        and(
          eq(memberships.userId, user.id),
          // A PIN session belongs to one device, so it only sees that device's shop.
          user.pinDevice
            ? eq(memberships.organizationId, user.pinDevice.organizationId)
            : undefined,
          eq(memberships.status, 'active'),
          eq(organizations.status, 'active'),
        ),
      )
      .groupBy(memberships.id, organizations.id, roles.id)
      .orderBy(asc(organizations.name));

    const { pinDevice: _device, ...publicUser } = user;
    return {
      user: publicUser,
      memberships: rows.map((r) => ({
        membershipId: r.membershipId,
        organization: { id: r.organizationId, name: r.organizationName },
        role: { key: r.roleKey, name: r.roleName },
        permissions: r.permissions,
        allBranches: r.allBranches,
        branchIds: r.allBranches ? [] : r.branchIds,
        hasPin: r.hasPin,
      })),
    };
  }
}
