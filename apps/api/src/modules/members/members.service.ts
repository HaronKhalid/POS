import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { MemberContext } from '../../access/member-context.js';
import {
  ASSIGNABLE_ROLES,
  SYSTEM_ROLES,
  isStrictSubset,
  type AssignableRoleKey,
  type PermissionKey,
} from '../../access/permissions.js';
import {
  isUniqueViolation,
  type Database,
  type Tx,
} from '../../db/database.js';
import {
  branches,
  membershipBranches,
  memberships,
  roles,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

export interface BranchScope {
  allBranches?: boolean;
  branchIds?: string[];
}

export interface CreateMemberInput extends BranchScope {
  fullName: string;
  phone?: string;
  roleKey: AssignableRoleKey;
  pin: string;
}

export interface UpdateMemberInput extends BranchScope {
  fullName?: string;
  phone?: string | null;
  roleKey?: AssignableRoleKey;
  status?: 'active' | 'disabled';
  pin?: string;
}

const permissionsOf = (roleKey: string): PermissionKey[] =>
  roleKey in SYSTEM_ROLES
    ? SYSTEM_ROLES[roleKey as keyof typeof SYSTEM_ROLES].permissions
    : [];

/**
 * Employee management. Escalation rules (scratchpad §5.6):
 * - nobody changes their own access;
 * - you can only manage, or grant, a role whose permissions are a strict subset of yours
 *   (owners manage managers and cashiers; managers manage cashiers only);
 * - a branch-restricted manager can only grant, and only manage people within, their own branches.
 */
@Injectable()
export class MembersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  roles(actor: MemberContext) {
    return Object.entries(SYSTEM_ROLES).map(([key, def]) => ({
      key,
      name: def.name,
      permissions: def.permissions,
      assignable:
        (ASSIGNABLE_ROLES as readonly string[]).includes(key) &&
        isStrictSubset(def.permissions, actor.permissions),
    }));
  }

  async list(actor: MemberContext) {
    const rows = await this.db
      .select({
        membershipId: memberships.id,
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        roleKey: roles.key,
        status: memberships.status,
        allBranches: memberships.allBranches,
        hasPin: sql<boolean>`${memberships.pinHash} is not null`,
        pinLocked: sql<boolean>`coalesce(${memberships.pinLockedUntil} > now(), false)`,
        branchIds: sql<
          string[]
        >`coalesce((select array_agg(mb.branch_id) from membership_branches mb where mb.membership_id = ${memberships.id}), '{}')`,
        createdAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .innerJoin(roles, eq(roles.id, memberships.roleId))
      .where(eq(memberships.organizationId, actor.organizationId))
      .orderBy(asc(users.fullName));

    if (actor.allBranches) return rows;
    const mine = new Set(actor.branchIds);
    return rows.filter(
      (r) =>
        r.membershipId === actor.membershipId ||
        r.branchIds.some((b) => mine.has(b)),
    );
  }

  async create(actor: MemberContext, input: CreateMemberInput) {
    this.assertCanGrantRole(actor, input.roleKey);
    const scope = this.resolveScope(actor, input, true);
    const pinHash = await this.hasher.hash(input.pin);

    return this.withPhoneConflict(() =>
      this.db.transaction(async (tx) => {
        await this.assertBranchesActive(
          tx,
          actor.organizationId,
          scope.branchIds,
        );
        const roleId = await this.systemRoleId(tx, input.roleKey);
        const [user] = await tx
          .insert(users)
          .values({ fullName: input.fullName, phone: input.phone ?? null })
          .returning({ id: users.id });
        const [membership] = await tx
          .insert(memberships)
          .values({
            organizationId: actor.organizationId,
            userId: user.id,
            roleId,
            allBranches: scope.allBranches,
            pinHash,
            phone: input.phone ?? null,
          })
          .returning({ id: memberships.id });
        await this.replaceBranches(
          tx,
          actor.organizationId,
          membership.id,
          scope,
        );
        await this.audit.record(
          {
            organizationId: actor.organizationId,
            actorUserId: actor.userId,
            action: 'membership.created',
            entityType: 'membership',
            entityId: membership.id,
            metadata: {
              roleKey: input.roleKey,
              allBranches: scope.allBranches,
              branchIds: scope.branchIds,
            },
          },
          tx,
        );
        return {
          membershipId: membership.id,
          userId: user.id,
          fullName: input.fullName,
          roleKey: input.roleKey,
          ...scope,
        };
      }),
    );
  }

  /** Phone + PIN sign-in needs one active member per phone in a shop (M4 §2). */
  private async withPhoneConflict<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (isUniqueViolation(error, 'memberships_org_phone_active_unique'))
        throw new ConflictException(
          'Another active employee of this shop already uses this phone number',
        );
      throw error;
    }
  }

  async update(
    actor: MemberContext,
    membershipId: string,
    input: UpdateMemberInput,
  ) {
    if (membershipId === actor.membershipId)
      throw new ForbiddenException('You cannot change your own access');
    if (input.roleKey) this.assertCanGrantRole(actor, input.roleKey);
    const changesScope =
      input.allBranches !== undefined || input.branchIds !== undefined;
    const pinHash = input.pin ? await this.hasher.hash(input.pin) : undefined;

    const result = await this.withPhoneConflict(() =>
      this.db.transaction(async (tx) => {
        const [target] = await tx
          .select({
            userId: memberships.userId,
            roleKey: roles.key,
            allBranches: memberships.allBranches,
            status: memberships.status,
          })
          .from(memberships)
          .innerJoin(roles, eq(roles.id, memberships.roleId))
          .where(
            and(
              eq(memberships.id, membershipId),
              eq(memberships.organizationId, actor.organizationId),
            ),
          )
          .for('update', { of: memberships });
        if (!target) throw new NotFoundException('Employee not found');

        const targetBranches = await tx
          .select({ branchId: membershipBranches.branchId })
          .from(membershipBranches)
          .where(eq(membershipBranches.membershipId, membershipId));
        this.assertCanManage(
          actor,
          target.roleKey,
          target.allBranches,
          targetBranches.map((b) => b.branchId),
        );

        let scope: { allBranches: boolean; branchIds: string[] } | undefined;
        if (changesScope) {
          scope = this.resolveScope(actor, input, true);
          await this.assertBranchesActive(
            tx,
            actor.organizationId,
            scope.branchIds,
          );
          await this.replaceBranches(
            tx,
            actor.organizationId,
            membershipId,
            scope,
          );
        }

        await tx
          .update(memberships)
          .set({
            ...(input.roleKey
              ? { roleId: await this.systemRoleId(tx, input.roleKey) }
              : {}),
            ...(input.status ? { status: input.status } : {}),
            ...(scope ? { allBranches: scope.allBranches } : {}),
            ...(pinHash
              ? { pinHash, pinFailedAttempts: 0, pinLockedUntil: null }
              : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            updatedAt: new Date(),
          })
          .where(eq(memberships.id, membershipId));

        if (input.fullName !== undefined || input.phone !== undefined) {
          await tx
            .update(users)
            .set({
              ...(input.fullName !== undefined
                ? { fullName: input.fullName }
                : {}),
              ...(input.phone !== undefined ? { phone: input.phone } : {}),
              updatedAt: new Date(),
            })
            .where(eq(users.id, target.userId));
        }

        await this.audit.record(
          {
            organizationId: actor.organizationId,
            actorUserId: actor.userId,
            action: 'membership.updated',
            entityType: 'membership',
            entityId: membershipId,
            metadata: {
              fields: Object.keys(input).filter((k) => k !== 'pin'),
              pinReset: !!pinHash,
              ...(input.roleKey
                ? { fromRole: target.roleKey, toRole: input.roleKey }
                : {}),
              ...(input.status
                ? { fromStatus: target.status, toStatus: input.status }
                : {}),
              ...(scope
                ? { allBranches: scope.allBranches, branchIds: scope.branchIds }
                : {}),
            },
          },
          tx,
        );
        return { userId: target.userId };
      }),
    );

    // Disabling or downgrading someone ends their sessions everywhere (access tokens expire within 15 minutes).
    if (input.status === 'disabled' || input.roleKey)
      await this.tokens.revokeAll(result.userId);
  }

  async setOwnPin(actor: MemberContext, pin: string) {
    const pinHash = await this.hasher.hash(pin);
    await this.db.transaction(async (tx) => {
      await tx
        .update(memberships)
        .set({
          pinHash,
          pinFailedAttempts: 0,
          pinLockedUntil: null,
          updatedAt: new Date(),
        })
        .where(eq(memberships.id, actor.membershipId));
      await this.audit.record(
        {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: 'membership.pin_changed',
          entityType: 'membership',
          entityId: actor.membershipId,
        },
        tx,
      );
    });
  }

  private assertCanGrantRole(actor: MemberContext, roleKey: string) {
    if (
      !(ASSIGNABLE_ROLES as readonly string[]).includes(roleKey) ||
      !isStrictSubset(permissionsOf(roleKey), actor.permissions)
    ) {
      throw new ForbiddenException('You cannot assign this role');
    }
  }

  private assertCanManage(
    actor: MemberContext,
    roleKey: string,
    allBranches: boolean,
    branchIds: string[],
  ) {
    if (
      roleKey === 'owner' ||
      !isStrictSubset(permissionsOf(roleKey), actor.permissions)
    ) {
      throw new ForbiddenException('You cannot change this employee');
    }
    if (!actor.allBranches) {
      const mine = new Set(actor.branchIds);
      if (allBranches || !branchIds.every((b) => mine.has(b))) {
        throw new ForbiddenException('You cannot change this employee');
      }
    }
  }

  private resolveScope(
    actor: MemberContext,
    input: BranchScope,
    required: boolean,
  ) {
    const allBranches = input.allBranches ?? false;
    const branchIds = allBranches ? [] : [...new Set(input.branchIds ?? [])];
    if (required && !allBranches && branchIds.length === 0) {
      throw new BadRequestException(
        'Choose at least one branch, or all branches',
      );
    }
    if (!actor.allBranches) {
      const mine = new Set(actor.branchIds);
      if (allBranches || !branchIds.every((b) => mine.has(b))) {
        throw new ForbiddenException(
          'You can only give access to your own branches',
        );
      }
    }
    return { allBranches, branchIds };
  }

  private async assertBranchesActive(
    tx: Tx,
    organizationId: string,
    branchIds: string[],
  ) {
    if (branchIds.length === 0) return;
    const found = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(
        and(
          eq(branches.organizationId, organizationId),
          eq(branches.status, 'active'),
          inArray(branches.id, branchIds),
        ),
      );
    if (found.length !== branchIds.length)
      throw new BadRequestException('Unknown or archived branch');
  }

  private async replaceBranches(
    tx: Tx,
    organizationId: string,
    membershipId: string,
    scope: { branchIds: string[] },
  ) {
    await tx
      .delete(membershipBranches)
      .where(eq(membershipBranches.membershipId, membershipId));
    if (scope.branchIds.length > 0) {
      await tx.insert(membershipBranches).values(
        scope.branchIds.map((branchId) => ({
          organizationId,
          membershipId,
          branchId,
        })),
      );
    }
  }

  private async systemRoleId(tx: Tx, key: string): Promise<string> {
    const [role] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.key, key), isNull(roles.organizationId)));
    return role.id;
  }
}
