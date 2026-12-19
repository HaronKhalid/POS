import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Database, DbOrTx } from '../db/database.js';
import {
  branches,
  membershipBranches,
  memberships,
  organizations,
  rolePermissions,
  roles,
} from '../db/schema.js';
import type { PermissionKey } from './permissions.js';

/** Who the caller is inside one organization. Always loaded from the database, never from the token. */
export interface MemberContext {
  membershipId: string;
  organizationId: string;
  userId: string;
  roleKey: string;
  permissions: ReadonlySet<PermissionKey>;
  allBranches: boolean;
  branchIds: readonly string[];
}

@Injectable()
export class MemberContextLoader {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** The active membership of `userId` in an active organization, or null. */
  async load(
    userId: string,
    organizationId: string,
    db: DbOrTx = this.db,
  ): Promise<MemberContext | null> {
    const rows = await db
      .select({
        membershipId: memberships.id,
        roleKey: roles.key,
        allBranches: memberships.allBranches,
        permissionKey: rolePermissions.permissionKey,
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
          eq(memberships.userId, userId),
          eq(memberships.organizationId, organizationId),
          eq(memberships.status, 'active'),
          eq(organizations.status, 'active'),
        ),
      );
    if (rows.length === 0) return null;

    const first = rows[0];
    const branchRows = first.allBranches
      ? []
      : await db
          .select({ branchId: membershipBranches.branchId })
          .from(membershipBranches)
          .where(
            and(
              eq(membershipBranches.membershipId, first.membershipId),
              eq(membershipBranches.organizationId, organizationId),
            ),
          );

    return {
      membershipId: first.membershipId,
      organizationId,
      userId,
      roleKey: first.roleKey,
      permissions: new Set(
        rows.flatMap((r) =>
          r.permissionKey ? [r.permissionKey as PermissionKey] : [],
        ),
      ),
      allBranches: first.allBranches,
      branchIds: branchRows.map((r) => r.branchId),
    };
  }
}

export function canAccessBranch(
  member: MemberContext,
  branchId: string,
): boolean {
  return member.allBranches || member.branchIds.includes(branchId);
}

/** 404 rather than 403, so branch ids outside the caller's scope reveal nothing. */
export function assertBranchAccess(
  member: MemberContext,
  branchId: string,
): void {
  if (!canAccessBranch(member, branchId))
    throw new NotFoundException('Branch not found');
}

/**
 * `assertBranchAccess`, plus: the branch must belong to the member's shop. An all-branches owner
 * passing another shop's branch id gets 404, not an empty report.
 */
export async function assertOwnBranch(
  db: DbOrTx,
  member: MemberContext,
  branchId: string,
): Promise<void> {
  assertBranchAccess(member, branchId);
  const [row] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(
      and(
        eq(branches.id, branchId),
        eq(branches.organizationId, member.organizationId),
      ),
    );
  if (!row) throw new NotFoundException('Branch not found');
}
